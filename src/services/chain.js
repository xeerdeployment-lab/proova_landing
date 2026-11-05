import {
  BaseError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  createWalletClient,
  custom,
  decodeErrorResult,
  decodeEventLog,
  encodeEventTopics,
  getAddress,
  pad,
  parseEventLogs,
  toHex,
  zeroAddress,
} from "viem";
import { RANK_IDS, erc20Abi, stakingAbi } from "../contracts/proovaStaking";
import { planConfig } from "../data/planConfig";
import { shortAddress } from "../lib/format";
import { formatCents } from "../lib/money";
import { HOUR_MS, dailyIncomeRows, upDownPerRecipientCents, upDownPoolCents, upDownTierFor, validateStakeCents, withdrawalBreakdown } from "../lib/plan";
import { addressPattern, storedReferrer } from "../lib/referrer";
import { centsToUnits, minBig, unitsToCents } from "../lib/units";
import { chain, chainId, deployBlock, explorerUrl, logRange, publicClient, rpcUrl, stakingAddress, txUrl } from "./chainConfig";
import { ApiError } from "./errors";
import { ensureNetwork, getProvider, walletState } from "./wallet";

export { connect as connectWallet, disconnect as disconnectWallet } from "./wallet";

/**
 * On-chain data source. Every balance, eligibility flag and limit is read from the ProovaStaking
 * contract; history is rebuilt from its events. Writes are wallet transactions that are simulated
 * first (so a revert is explained before the wallet opens) and are reported complete only after the
 * receipt confirms. The snapshot has the same shape as the development ledger's, so every page
 * renders unchanged.
 */

// Without a deployment block only this many recent blocks are scanned, and history is marked partial.
const fallbackRange = 200_000n;
// Logs deeper than this are treated as final and cached; the tail is re-read on every refresh.
const reorgDepth = 20n;
const nameKey = "proova.displayName";

const shortHash = (hash) => `${hash.slice(0, 10)}…${hash.slice(-6)}`;
const iso = (seconds) => (seconds ? new Date(Number(seconds) * 1000).toISOString() : null);

function requireConfig() {
  if (!stakingAddress) throw new ApiError("config", "VITE_STAKING_ADDRESS is not a valid contract address.", 500);
  if (!rpcUrl) throw new ApiError("config", `No RPC URL is configured for chain ${chainId}. Set VITE_RPC_URL.`, 500);
}

const read = (functionName, args = []) => publicClient.readContract({ address: stakingAddress, abi: stakingAbi, functionName, args });

/**
 * The reward breakdown the earlier implementation returned from `getRewardBreakdown`, assembled
 * from the views this one exposes. The lifetime cap is what has been counted plus what remains.
 */
async function readRewards(address) {
  const [[directClaimable, upDownClaimable, totalClaimableGross], dailyEstimate, info, rank] = await Promise.all([
    read("getClaimableRewards", [address]),
    read("getDailyRewardEstimate", [address]),
    read("getUserInfo", [address]),
    read("getRank", [address]),
  ]);
  return {
    directClaimable,
    upDownClaimable,
    totalClaimableGross,
    dailyEstimate,
    initiatorPending: rank.initiatorPending,
    explorerPending: rank.explorerPending,
    builderPending: rank.builderPending,
    remainingCapability: info.remainingCapability,
    lifetimeConsumed: info.lifetimeConsumed,
    lifetimeCap: info.lifetimeConsumed + info.remainingCapability,
  };
}

/**
 * USDT a daily claim can draw on. The contract has no separate daily pool (`dailyAvailable` is always
 * zero): it pays from the token balance minus what is reserved for direct, up/down and rank payouts,
 * i.e. everything except `stakeSurplus`. This mirrors the check in `claimDailyReward`.
 */
async function readDailyAvailable() {
  const { tokenBalance, bucketSum, stakeSurplus } = await read("getProtocolAccounting");
  const reserved = bucketSum - stakeSurplus;
  return tokenBalance > reserved ? tokenBalance - reserved : 0n;
}

/* ───────── Static contract values ───────── */

let statics = null;
let unitValue = null;
function getStatics() {
  requireConfig();
  statics ??= Promise.all([read("unit"), read("usdt")]).then(([unit, token]) => {
    unitValue = unit;
    return { unit, token };
  });
  statics.catch(() => {
    statics = null;
  });
  return statics;
}

const fmtUnits = (units) => (unitValue ? formatCents(unitsToCents(units, unitValue)) : `${units} units`);

/* ───────── Errors ───────── */

const revertMessages = {
  ActiveStakeExists: () => "This wallet already has an active stake. Use restake to add to it.",
  ReferrerImmutable: ([ref]) => `Your referrer is permanently set to ${shortAddress(ref)}.`,
  NoActiveStake: () => "This wallet has no active stake.",
  SelfReferral: () => "You can't use your own address as the referrer.",
  ReferrerNotRegistered: ([ref]) => `${shortAddress(ref)} hasn't staked yet, so it can't be used as a referrer.`,
  RestakeBelowPrevious: ([, previous]) => `A restake must be at least your last stake of ${fmtUnits(previous)}.`,
  InvalidStakeAmount: () => "Stakes must be between $30 and $1,200.",
  StakeNotMultiple: () => "Stakes must be in $10 steps.",
  InvalidAddress: () => "That address can't be used here.",
  ZeroAmount: () => "Enter an amount greater than zero.",
  InvalidWithdrawAmount: () => "The minimum withdrawal is $1.00.",
  InsufficientClaimable: ([, available]) => `Only ${fmtUnits(available)} is claimable.`,
  InsufficientCapability: ([, remaining]) => `Only ${fmtUnits(remaining)} of reward capability remains on this stake.`,
  InsufficientDailyPool: ([requested, available]) => `The contract has ${fmtUnits(available)} of unreserved USDT, not enough for this ${fmtUnits(requested)} claim. Try again later.`,
  InsufficientBacking: () => "The rank pool doesn't hold enough to pay this claim yet.",
  DailyClaimTooSoon: ([next]) => `Your next daily claim opens ${new Date(Number(next) * 1000).toLocaleString()}.`,
  NothingToClaim: () => "There is nothing to claim yet.",
  NotEligible: () => "An active stake is required for this claim.",
  InvalidRank: () => "Unknown rank.",
  InexactTransfer: () => "The token moved a different amount than requested. Fee-on-transfer tokens are not supported.",
  ObligationExceedsNet: () => "The contract's accounting check stopped this transaction. Please contact support.",
  AccountingMismatch: () => "The contract's accounting check stopped this transaction. Please contact support.",
  Insolvency: () => "The contract's solvency check stopped this transaction. Please contact support.",
  EnforcedPause: () => "The contract is paused by the operator. Balances are safe and can be used once it resumes.",
  SafeERC20FailedOperation: () => "The USDT transfer failed. Check your USDT balance and approval, then try again.",
  NativeTokenNotAccepted: () => "This contract only accepts USDT, not BNB.",
  ERC20InsufficientBalance: () => "Your USDT balance is too low for this amount.",
  ERC20InsufficientAllowance: () => "The USDT approval is lower than this amount. Approve it again in your wallet.",
};

const revertData = (error) => {
  const data = typeof error?.data === "object" ? error.data?.data : error?.data;
  return typeof data === "string" && /^0x[0-9a-fA-F]{8}/.test(data) ? data : null;
};

/**
 * Raw revert bytes, for RPCs that report a revert with a non-standard error code (viem only decodes
 * code 3 automatically; some providers use -32000).
 */
function decodeRevert(error) {
  const holder = error.walk((e) => revertData(e) != null);
  const data = holder ? revertData(holder) : null;
  if (!data) return null;
  try {
    return decodeErrorResult({ abi: [...stakingAbi, ...erc20Abi], data });
  } catch {
    return null;
  }
}

const revertError = (name, args, fallback) => new ApiError(name ?? "reverted", revertMessages[name]?.(args ?? []) ?? fallback ?? "The contract rejected this transaction.", 0);

export function toApiError(error) {
  if (error instanceof ApiError) return error;
  if (error?.code === 4001 || (error instanceof BaseError && error.walk((e) => e instanceof UserRejectedRequestError))) {
    return new ApiError("rejected", "You rejected the request in your wallet. Nothing was sent.", 0);
  }
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) {
      return revertError(revert.data.errorName, revert.data.args, revert.shortMessage);
    }
    const decoded = decodeRevert(error);
    if (decoded) return revertError(decoded.errorName, decoded.args);
    if (revert instanceof ContractFunctionRevertedError) return new ApiError("reverted", revert.reason ?? revert.shortMessage, 0);
    if (error.walk((e) => e?.name === "HttpRequestError" || e?.name === "TimeoutError")) {
      return new ApiError("network", "The blockchain RPC could not be reached. Check your connection and try again.", 0);
    }
    if (/insufficient funds/i.test(error.message)) {
      return new ApiError("gas", `Your wallet doesn't have enough ${chain.nativeCurrency.symbol} to pay the network fee.`, 0);
    }
    return new ApiError("chain", error.shortMessage, 0);
  }
  return new ApiError("chain", error?.message ?? "The transaction could not be completed.", 0);
}

/* ───────── Signer ───────── */

/**
 * A wallet client for the account the dashboard is showing. Refuses if the wallet switched account,
 * and asks the wallet to move to the configured chain before anything is signed.
 */
async function signer() {
  const provider = getProvider();
  const expected = walletState().address;
  const accounts = await provider.request({ method: "eth_accounts" });
  const active = accounts?.[0] ? getAddress(accounts[0]) : null;
  if (active !== expected) throw new ApiError("wallet_changed", "Your wallet switched accounts. Sign in again with the new account before sending.", 0);
  await ensureNetwork();
  return { client: createWalletClient({ account: expected, chain, transport: custom(provider) }), address: expected };
}

/* ───────── Transactions ───────── */

// Idempotency key → broadcast hash. A retry with the same key waits on the first transaction instead
// of sending a second one.
const sentByKey = new Map();

/**
 * Simulates, sends and confirms one transaction. `onState` reports each wallet step for the UI:
 * "wallet" (waiting for the member to confirm), "pending" (broadcast, with hash), "confirmed".
 */
async function send({ functionName, args = [], key, address = stakingAddress, abi = stakingAbi, onState = () => {} }) {
  const { client, address: account } = await signer();
  let hash = key ? sentByKey.get(key) : null;
  if (!hash) {
    const { request } = await publicClient.simulateContract({ account, address, abi, functionName, args }).catch((error) => {
      throw toApiError(error);
    });
    onState("wallet");
    hash = await client.writeContract(request).catch((error) => {
      throw toApiError(error);
    });
    if (key) sentByKey.set(key, hash);
  }
  onState("pending", hash);
  let receipt;
  try {
    receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  } catch {
    const error = new ApiError("tx_unconfirmed", `Transaction ${shortHash(hash)} was sent, but its confirmation hasn't been seen yet. Check it on the explorer before trying again.`, 0);
    error.txHash = hash;
    throw error;
  }
  if (key) sentByKey.delete(key);
  if (receipt.status !== "success") {
    throw new ApiError("tx_reverted", `Transaction ${shortHash(hash)} reverted on-chain. No funds moved.`, 0);
  }
  onState("confirmed", hash);
  return receipt;
}

const eventArgs = (receipt, eventName) => parseEventLogs({ abi: stakingAbi, logs: receipt.logs, eventName })[0]?.args ?? null;

async function result(receipt, amountCents, extra = {}) {
  return {
    transactionId: receipt.transactionHash,
    txHash: receipt.transactionHash,
    explorerUrl: txUrl(receipt.transactionHash),
    status: "completed",
    amountCents,
    ...extra,
    account: await getAccount(),
  };
}

async function approveIfNeeded(owner, token, units, key, progress) {
  progress("approve", "checking");
  const [balance, allowance] = await Promise.all([
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, stakingAddress] }),
  ]);
  if (balance < units) throw new ApiError("insufficient_balance", `Your wallet holds ${fmtUnits(balance)} USDT; this stake needs ${fmtUnits(units)}.`, 0);
  if (allowance >= units) {
    progress("approve", "skipped");
    return;
  }
  // Exact-amount approval: the contract is never given a standing allowance beyond this stake.
  await send({ address: token, abi: erc20Abi, functionName: "approve", args: [stakingAddress, units], key: key && `${key}:approve`, onState: (state, hash) => progress("approve", state, hash) });
}

/**
 * Stake, restake or next-cycle stake. Two wallet steps, reported through `onProgress(step, state,
 * hash)`: "approve" (the exact USDT amount; skipped when already approved) then "stake".
 */
async function stakeTx({ amountCents, referrer }, key, kind, onProgress = () => {}) {
  const progress = (step, state, hash) => onProgress({ step, state, hash: hash ?? null, explorerUrl: hash ? txUrl(hash) : null });
  const { unit, token } = await getStatics();
  const errors = validateStakeCents(amountCents);
  if (errors.length) throw new ApiError("invalid_amount", errors[0], 422);
  const { address } = await signer();
  const units = centsToUnits(amountCents, unit);
  const [position, referral, paused] = await Promise.all([read("getUserStake", [address]), read("getReferralInfo", [address]), read("paused")]);
  const registered = position.firstStakeAt > 0n;
  const stakeState = (state, hash) => progress("stake", state, hash);
  // Everything the stake would revert on is checked before the approval, so a member never pays for
  // an approval whose stake can't go through.
  if (paused) throw new ApiError("EnforcedPause", revertMessages.EnforcedPause(), 409);

  let call;
  if (kind === "stake" && !registered) {
    // Registration requires a referrer. The contract would accept the zero address, so the
    // requirement is enforced here, before anything is sent.
    const ref = String(referrer ?? "").trim();
    if (!ref) throw new ApiError("referrer_required", "A referrer is required. Enter the wallet address of the member who invited you.", 422);
    if (!addressPattern.test(ref)) throw new ApiError("invalid_referrer", "The referrer must be a wallet address (0x…).", 422);
    const resolved = getAddress(ref);
    if (resolved === address) throw new ApiError("invalid_referrer", "You can't use your own address as the referrer.", 422);
    if ((await read("getUserStake", [resolved])).firstStakeAt === 0n) {
      throw new ApiError("ReferrerNotRegistered", revertMessages.ReferrerNotRegistered([resolved]), 422);
    }
    call = { functionName: "stake", args: [units, resolved] };
  } else if (!registered) {
    throw new ApiError("NoActiveStake", "Open your first stake before restaking.", 409);
  } else if (kind === "stake") {
    throw new ApiError("ActiveStakeExists", "This wallet has already staked. Use Restake on the Stake page to add to it or to open your next stake.", 409);
  } else if (position.active) {
    if (units < position.lastGross) throw new ApiError("invalid_amount", `A restake must be at least your last stake of ${fmtUnits(position.lastGross)}.`, 422);
    call = { functionName: "restake", args: [units] };
  } else {
    // The previous stake's capability is used up: the contract opens the next cycle through `stake`
    // with the stored referrer. The plan requires at least the last amount; the contract does not
    // enforce that floor, so it is checked here.
    if (units < position.lastGross) throw new ApiError("invalid_amount", `Your new stake must be at least your last stake of ${fmtUnits(position.lastGross)}.`, 422);
    call = { functionName: "stake", args: [units, referral.referrer] };
  }

  await approveIfNeeded(address, token, units, key, progress);
  const receipt = await send({ ...call, key, onState: stakeState });
  return result(receipt, amountCents);
}

async function withdrawTx({ amountCents }, key) {
  const { unit } = await getStatics();
  const { address } = await signer();
  const breakdown = await readRewards(address);
  const exactMax = minBig(breakdown.totalClaimableGross, breakdown.remainingCapability);
  // "Max" in cents is floored; send the exact on-chain maximum so no dust is stranded.
  const units = amountCents >= unitsToCents(exactMax, unit) ? exactMax : centsToUnits(amountCents, unit);
  if (units < unit) throw new ApiError("invalid_amount", "The minimum withdrawal is $1.00.", 422);
  const receipt = await send({ functionName: "withdraw", args: [units], key });
  const event = eventArgs(receipt, "WithdrawalProcessed");
  const memberCents = event ? unitsToCents(event.userAmount, unit) : withdrawalBreakdown(amountCents).memberCents;
  return result(receipt, unitsToCents(units, unit), { breakdown: { ...withdrawalBreakdown(unitsToCents(units, unit)), memberCents } });
}

async function claimDailyTx(key) {
  const { unit } = await getStatics();
  const { address } = await signer();
  const receipt = await send({ functionName: "claimDailyReward", key });
  const event = eventArgs(receipt, "DailyRewardClaimed");
  // The claim moves the anchor by whole days, not to the claim time, so read the next window back.
  const next = await read("nextDailyClaimAt", [address]).catch(() => 0n);
  const nextMs = next > 0n ? Number(next) * 1000 : (event ? Number(event.timestamp) * 1000 : Date.now()) + planConfig.dailyIncome.claimIntervalHours * HOUR_MS;
  return result(receipt, event ? unitsToCents(event.amount, unit) : 0, { nextClaimAt: new Date(nextMs).toISOString() });
}

async function claimRankTx({ rank }, key) {
  const { unit } = await getStatics();
  if (![1, 2, 3].includes(rank)) throw new ApiError("invalid_rank", "Unknown rank.", 422);
  const receipt = await send({ functionName: "claimRankReward", args: [rank], key });
  const event = eventArgs(receipt, "RankRewardClaimed");
  return result(receipt, event ? unitsToCents(event.amount, unit) : 0);
}

/* ───────── Event history ───────── */

// Events where the wallet is the first indexed topic, and where it is the second (recipient/referrer).
const ownEvents = ["Staked", "Restaked", "StakeRenewed", "StakeCapabilityCompleted", "WithdrawalProcessed", "DailyRewardClaimed", "RankQualified", "RankRewardClaimed", "CapabilityTierUpdated"];
const receivedEvents = ["DirectRewardAccrued", "UpDownRewardAccrued", "WithdrawalUpDownAllocated", "ReferralRegistered"];
const signatures = (names) => names.map((eventName) => encodeEventTopics({ abi: stakingAbi, eventName })[0]);
const ownTopics = signatures(ownEvents);
const receivedTopics = signatures(receivedEvents);

const historyKey = (address) => `proova.history.v1:${chain.id}:${stakingAddress}:${address}`;

function readHistory(address) {
  try {
    const parsed = JSON.parse(localStorage.getItem(historyKey(address)) ?? "null");
    if (parsed && Array.isArray(parsed.logs)) return parsed;
  } catch {
    // A missing or unreadable cache just means a full scan.
  }
  return { scannedTo: null, logs: [] };
}

function writeHistory(address, value) {
  try {
    localStorage.setItem(historyKey(address), JSON.stringify(value));
  } catch {
    // History is re-read from the chain next time.
  }
}

const serialize = (args) => Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === "bigint" ? value.toString() : value]));

async function runLimited(items, limit, task) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await task(items[next++]);
  });
  await Promise.all(workers);
}

async function fetchLogs(address, from, to) {
  if (from > to) return [];
  const topic = pad(address.toLowerCase(), { size: 32 });
  const ranges = [];
  for (let start = from; start <= to; start += logRange) ranges.push([start, start + logRange - 1n < to ? start + logRange - 1n : to]);
  const raw = [];
  await runLimited(ranges, 4, async ([start, end]) => {
    const filter = (topics) => ({ address: stakingAddress, fromBlock: toHex(start), toBlock: toHex(end), topics });
    const [own, received] = await Promise.all([
      publicClient.request({ method: "eth_getLogs", params: [filter([ownTopics, topic])] }),
      publicClient.request({ method: "eth_getLogs", params: [filter([receivedTopics, null, topic])] }),
    ]);
    raw.push(...own, ...received);
  });

  const decoded = raw.flatMap((log) => {
    try {
      const { eventName, args } = decodeEventLog({ abi: stakingAbi, data: log.data, topics: log.topics });
      return [{ key: `${log.transactionHash}:${Number(log.logIndex)}`, eventName, args: serialize(args), blockNumber: Number(BigInt(log.blockNumber)), txHash: log.transactionHash, logIndex: Number(log.logIndex) }];
    } catch {
      return [];
    }
  });
  const blocks = [...new Set(decoded.map((log) => log.blockNumber))];
  const times = new Map(await Promise.all(blocks.map(async (number) => [number, Number((await publicClient.getBlock({ blockNumber: BigInt(number) })).timestamp)])));
  decoded.forEach((log) => (log.at = times.get(log.blockNumber)));
  return decoded;
}

async function loadHistory(address, latest) {
  const cache = readHistory(address);
  const safeTip = latest > reorgDepth ? latest - reorgDepth : 0n;
  const origin = deployBlock ?? (latest > fallbackRange ? latest - fallbackRange : 0n);
  const start = cache.scannedTo != null ? BigInt(cache.scannedTo) + 1n : origin;

  const settled = start <= safeTip ? await fetchLogs(address, start, safeTip) : [];
  const tail = await fetchLogs(address, start > safeTip ? start : safeTip + 1n, latest);
  if (start <= safeTip) writeHistory(address, { scannedTo: safeTip.toString(), logs: [...cache.logs, ...settled] });

  const unique = new Map([...cache.logs, ...settled, ...tail].map((log) => [log.key, log]));
  const logs = [...unique.values()].sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  return { logs, partial: deployBlock == null };
}

/* ───────── Account snapshot ───────── */

const rankById = Object.fromEntries(planConfig.ranks.map((rank) => [RANK_IDS[rank.id], rank]));

function ledgerRows(logs, unit) {
  const cents = (value) => unitsToCents(value, unit);
  const rows = [];
  for (const log of logs) {
    const { args } = log;
    const base = {
      id: `${shortHash(log.txHash)}·${log.logIndex}`,
      at: iso(log.at),
      status: "completed",
      relatedId: log.txHash,
      txHash: log.txHash,
      explorerUrl: txUrl(log.txHash),
      allocations: [],
    };
    switch (log.eventName) {
      case "Staked":
      case "StakeRenewed":
      case "Restaked": {
        const gross = cents(args.grossAmount ?? args.newGross);
        const label = log.eventName === "Restaked" ? "Restake" : log.eventName === "StakeRenewed" ? "New stake (next cycle)" : "Stake";
        rows.push({
          ...base,
          category: log.eventName === "Restaked" ? "restake" : "stake",
          label,
          direction: "external",
          amountCents: gross,
          detail: `${label} of ${formatCents(gross)} from your wallet. ${formatCents(cents(args.platformFee))} went to the treasury as the 10% platform fee.`,
          allocations: [
            { label: "Platform fee (10%)", cents: cents(args.platformFee) },
            { label: "Net allocation (90%)", cents: cents(args.netAllocation) },
          ],
          meta: { kind: log.eventName },
        });
        break;
      }
      case "DirectRewardAccrued":
        rows.push({
          ...base,
          category: "direct_reward",
          label: "Direct reward",
          direction: "credit",
          amountCents: cents(args.amount),
          sourceId: getAddress(args.staker),
          counterparty: { address: getAddress(args.staker), relation: "Direct referral", url: explorerUrl ? `${explorerUrl}/address/${getAddress(args.staker)}` : null },
          detail: `9% of ${shortAddress(args.staker)}'s ${formatCents(cents(args.grossStake))} stake, added to your claimable balance. It is paid out through the withdrawal split.`,
          allocations: [{ label: "Source stake", cents: cents(args.grossStake) }],
        });
        break;
      case "UpDownRewardAccrued":
        rows.push({
          ...base,
          category: "updown_reward",
          label: "Up/Down reward",
          direction: "credit",
          amountCents: cents(args.amount),
          detail: `0.45% of a ${formatCents(cents(args.grossStake))} stake by ${shortAddress(args.staker)}, your ${args.side === 1 ? "downline" : "upline"} on the global line.`,
          allocations: [{ label: "Source stake", cents: cents(args.grossStake) }],
          meta: { side: args.side === 1 ? "downline" : "upline" },
          counterparty: lineCounterparty(args.staker, args.side),
        });
        break;
      case "WithdrawalUpDownAllocated":
        rows.push({
          ...base,
          category: "updown_reward",
          label: "Up/Down share of a withdrawal",
          direction: "credit",
          amountCents: cents(args.amount),
          detail: `Your equal share of the 45% up/down allocation from ${shortAddress(args.withdrawer)}'s withdrawal (your ${args.side === 1 ? "downline" : "upline"}).`,
          meta: { side: args.side === 1 ? "downline" : "upline" },
          counterparty: lineCounterparty(args.withdrawer, args.side),
        });
        break;
      case "WithdrawalProcessed": {
        const gross = cents(args.grossAmount);
        rows.push({
          ...base,
          category: "withdrawal",
          label: "Withdrawal",
          direction: "debit",
          amountCents: gross,
          detail: `Gross withdrawal of ${formatCents(gross)}. ${formatCents(cents(args.userAmount))} was paid to your wallet.`,
          allocations: [
            { label: "Paid to you (45% + rounding)", cents: cents(args.userAmount) },
            { label: "Up/down allocation (45%)", cents: cents(args.upDownAmount) },
            { label: "Initiator pool (4%)", cents: cents(args.initiatorAmount) },
            { label: "Explorer pool (3%)", cents: cents(args.explorerAmount) },
            { label: "Builder pool (3%)", cents: cents(args.builderAmount) },
          ],
        });
        break;
      }
      case "DailyRewardClaimed":
        rows.push({
          ...base,
          category: "daily_income",
          label: "Daily income claim",
          direction: "credit",
          amountCents: cents(args.amount),
          detail: "Paid in full from the daily reward pool straight to your wallet.",
        });
        break;
      case "RankRewardClaimed": {
        const rank = rankById[Number(args.rank)];
        rows.push({
          ...base,
          category: "rank_reward",
          label: `${rank?.name ?? "Rank"} rank reward`,
          direction: "credit",
          amountCents: cents(args.amount),
          detail: `Your share of the ${rank?.name ?? ""} pool, paid in full to your wallet.`,
          meta: { rankId: rank?.id },
        });
        break;
      }
      default:
        break;
    }
  }
  return rows;
}

function notificationsFrom(logs, unit) {
  const cents = (value) => formatCents(unitsToCents(value, unit));
  const copy = {
    Staked: (a) => ["stake", "Stake confirmed", `Your ${cents(a.grossAmount)} stake is active.`],
    StakeRenewed: (a) => ["stake", "New stake confirmed", `Your ${cents(a.grossAmount)} stake opened a new reward cycle.`],
    Restaked: (a) => ["stake", "Restake confirmed", `Your ${cents(a.newGross)} restake was added to your stake.`],
    DirectRewardAccrued: (a) => ["referral", "Direct reward credited", `${cents(a.amount)} from ${shortAddress(a.staker)}'s stake.`],
    ReferralRegistered: (a) => ["referral", "New direct referral", `${shortAddress(a.user)} staked with your referral.`],
    WithdrawalProcessed: (a) => ["withdrawal", "Withdrawal completed", `${cents(a.userAmount)} was paid to your wallet.`],
    DailyRewardClaimed: (a) => ["reward", "Daily income claimed", `${cents(a.amount)} was paid to your wallet.`],
    RankQualified: (a) => ["rank", `Rank achieved: ${rankById[Number(a.rank)]?.name ?? "Rank"}`, "You met the requirements inside the 72-hour window."],
    RankRewardClaimed: (a) => ["rank", "Rank reward claimed", `${cents(a.amount)} was paid to your wallet.`],
    StakeCapabilityCompleted: () => ["reward", "Reward capability reached", "Your stake has closed. Open a new stake to keep earning and withdrawing."],
    CapabilityTierUpdated: (a) => ["reward", `Lifetime multiplier raised to ${a.multiplier}x`, `${a.qualifyingDirects} qualifying direct referrals inside the 10-day window.`],
  };
  return logs
    .filter((log) => copy[log.eventName])
    .slice(-40)
    .reverse()
    .map((log) => {
      const [type, title, body] = copy[log.eventName](log.args);
      return { id: log.key, type, title, body, at: iso(log.at) };
    });
}

/**
 * Who triggered an up/down event, from the receiver's side. The contract's `side` is the receiver's place relative
 * to the staker or withdrawer (1 = their upline, 2 = their downline), so side 1 means that wallet is your downline.
 */
function lineCounterparty(wallet, side) {
  const address = getAddress(wallet);
  return { address, relation: side === 1 ? "Downline" : "Upline", url: explorerUrl ? `${explorerUrl}/address/${address}` : null };
}

/** The nearest `maxScan` wallets on one side of the global line, nearest first, with whether each counts toward the tier cap. */
async function neighbourLine(address, side, available, cap, ownPosition) {
  const scan = Math.min(Number(available), planConfig.upDown.maxScan);
  if (scan === 0) return { members: [], eligible: 0 };
  const fn = side === "up" ? "getUplineRecipient" : "getDownlineRecipient";
  const neighbours = await Promise.all(Array.from({ length: scan }, (_, index) => read(fn, [address, BigInt(index)])));
  const positions = await Promise.all(neighbours.map((neighbour) => read("getUserStake", [neighbour])));
  let paid = 0;
  const members = neighbours.map((neighbour, index) => {
    const active = positions[index].active;
    const earning = Boolean(cap) && active && paid < cap;
    if (earning) paid += 1;
    return {
      address: getAddress(neighbour),
      name: displayName(getAddress(neighbour)),
      distance: index + 1,
      position: side === "up" ? ownPosition - index - 1 : ownPosition + index + 1,
      url: explorerUrl ? `${explorerUrl}/address/${getAddress(neighbour)}` : null,
      active,
      earning,
    };
  });
  return { members, eligible: paid };
}

// Members are identified by their wallet address; there are no editable display names on chain.
function displayName(address) {
  return shortAddress(address);
}

/**
 * The snapshot for the connected wallet, or — in the admin overview — for `target`. Every read is a
 * public contract view, so any member's account can be rebuilt without their wallet.
 */
export async function getAccount(target = null) {
  const { unit } = await getStatics();
  const address = target ? getAddress(target) : walletState().address;
  if (!address) throw new ApiError("wallet_disconnected", "Connect your wallet to load your account.", 401);
  const cents = (value) => unitsToCents(value, unit);

  const [block, position, referral, rank, rewards, nextClaim, dailyPool, paused, uplineCount, downlineCount, ...levelCounts] = await Promise.all([
    publicClient.getBlock(),
    read("getUserStake", [address]),
    read("getReferralInfo", [address]),
    read("getRank", [address]),
    readRewards(address),
    read("nextDailyClaimAt", [address]),
    readDailyAvailable(),
    read("paused"),
    read("getUplineCount", [address]),
    read("getDownlineCount", [address]),
    ...Array.from({ length: 10 }, (_, index) => read("getActiveReferralCount", [address, BigInt(index + 1)])),
  ]);
  const nowMs = Number(block.timestamp) * 1000;
  const registered = position.firstStakeAt > 0n;
  const tier = upDownTierFor(position.active ? cents(position.activeGross) : null);

  const ownPosition = Number(referral.globalPosition);
  const [{ logs, partial }, upLine, downLine] = await Promise.all([
    loadHistory(address, block.number),
    neighbourLine(address, "up", uplineCount, position.active ? tier?.upline : 0, ownPosition),
    neighbourLine(address, "down", downlineCount, position.active ? tier?.downline : 0, ownPosition),
  ]);
  const eligibleUp = upLine.eligible;
  const eligibleDown = downLine.eligible;
  const ledger = ledgerRows(logs, unit).sort((a, b) => new Date(b.at) - new Date(a.at));

  const directAddresses = [...new Set(logs.filter((log) => log.eventName === "ReferralRegistered").map((log) => getAddress(log.args.user)))];
  const directPositions = await Promise.all(directAddresses.map((direct) => read("getUserStake", [direct])));

  /* Stake */
  const stakeRows = ledger.filter((row) => row.category === "stake" || row.category === "restake").reverse();
  const history = stakeRows
    .map((row, index) => {
      const latest = index === stakeRows.length - 1;
      return {
        id: row.id,
        kind: row.category,
        amountCents: row.amountCents,
        status: latest && position.active ? "active" : "closed",
        createdAt: row.at,
        confirmedAt: row.at,
        closedAt: latest ? (position.active ? null : (ledgerClosedAt(logs) ?? null)) : stakeRows[index + 1].at,
        txHash: row.txHash,
      };
    })
    .reverse();
  const active = position.active
    ? { id: `position-${referral.globalPosition}`, kind: "stake", amountCents: cents(position.activeGross), status: "active", createdAt: iso(position.lastStakeAt), confirmedAt: iso(position.lastStakeAt) }
    : null;
  const lastCents = registered ? cents(position.lastGross) : null;

  /* Capability */
  const enhanced = [...planConfig.capability.enhanced].sort((a, b) => a.directs - b.directs);
  const multiple = Number(referral.multiplier) || planConfig.capability.baseMultiple;
  const maxCents = cents(rewards.lifetimeCap);
  const countedCents = cents(rewards.lifetimeConsumed);
  const remainingCents = cents(rewards.remainingCapability);
  const windowEndsAt = registered ? Number(referral.capabilityWindowEnd) * 1000 : null;
  const windowOpen = registered && !referral.capabilityFinalized;
  const reached = registered && (!position.active || rewards.remainingCapability === 0n);
  const capability = {
    baseMultiple: planConfig.capability.baseMultiple,
    multiple,
    stakeCents: cents(position.totalQualifyingGross),
    maxCents,
    countedCents,
    remainingCents,
    progress: maxCents > 0 ? Math.min(1, countedCents / maxCents) : 0,
    reached,
    window: {
      days: 10,
      endsAt: windowEndsAt,
      open: windowOpen,
      directsInWindow: Number(referral.qualifyingDirects),
      nextTier: windowOpen ? (enhanced.find((item) => item.multiple > multiple) ?? null) : null,
    },
  };

  /* Balances: direct + up/down are gross claimables; daily and rank claims pay the wallet directly. */
  const claimableCents = cents(rewards.totalClaimableGross);
  const availableCents = cents(minBig(rewards.totalClaimableGross, rewards.remainingCapability));
  const rankPending = [rewards.initiatorPending, rewards.explorerPending, rewards.builderPending];
  const credits = ledger.filter((row) => row.direction === "credit");
  const withdrawals = ledger.filter((row) => row.category === "withdrawal");
  const sum = (rows) => rows.reduce((total, row) => total + row.amountCents, 0);
  const balances = {
    availableCents,
    claimableCents,
    directClaimableCents: cents(rewards.directClaimable),
    upDownClaimableCents: cents(rewards.upDownClaimable),
    totalEarnedCents: sum(credits),
    pendingRewardsCents: rankPending.reduce((total, value) => total + cents(value), 0),
    withdrawnCents: sum(withdrawals),
    pendingWithdrawalCents: 0,
  };

  /* Daily */
  const counts = levelCounts.map(Number);
  // `getDailyRewardEstimate` is the pending total (one day's rate × every finished, unclaimed day) and
  // is zero inside an unfinished day. The per-day rate comes from the level counts, as in the contract.
  const income = dailyIncomeRows(counts);
  const totalCents = income.totalCents;
  const pending = rewards.dailyEstimate;
  const pendingCents = cents(pending);
  const dayMs = planConfig.dailyIncome.claimIntervalHours * HOUR_MS;
  const nextClaimMs = nextClaim > 0n ? Number(nextClaim) * 1000 : null;
  // Mirrors `_owedDailyDays`: before the first claim the first day is owed at once, counted from the stake.
  const anchorMs = nextClaimMs != null ? nextClaimMs - dayMs : registered ? Number(position.firstStakeAt) * 1000 : null;
  const pendingDays = anchorMs == null ? 0 : Math.floor((nowMs - anchorMs) / dayMs) + (nextClaimMs == null ? 1 : 0);
  const windowOpenDaily = pendingDays > 0;
  const dailyBlocker = !position.active
    ? "An active stake is required to claim daily income."
    : totalCents === 0
      ? "No active referrals in your 10 levels yet."
      : !windowOpenDaily || pending === 0n
        ? "The next day of income finishes 24 hours after your last claimed day."
        : pending > rewards.remainingCapability
          ? `Your pending ${formatCents(pendingCents)} is more than your remaining capability of ${formatCents(remainingCents)}. The contract pays daily income only in full.`
          : dailyPool < pending
            ? `The contract has ${formatCents(cents(dailyPool))} of unreserved USDT, not enough for your pending ${formatCents(pendingCents)}. Claims resume when more is available.`
            : paused
              ? "The contract is paused by the operator."
              : null;
  const dailyRows = ledger.filter((row) => row.category === "daily_income");

  /* Ranks */
  const directCounts = { initiator: referral.directs30, explorer: referral.directs60, builder: referral.directs120 };
  const flags = { initiator: rank.initiator, explorer: rank.explorer, builder: rank.builder };
  const deadline = registered ? Number(rank.rankWindowEnd) * 1000 : null;
  const ownWindowCents = cents(rank.ownStakeInWindow);
  const rankList = planConfig.ranks.map((item, index) => {
    const achieved = flags[item.id];
    const directs = Number(directCounts[item.id]);
    const expired = registered && !rank.rankWindowOpen;
    const selfMet = ownWindowCents >= item.selfStakeCents;
    return {
      ...item,
      contractId: RANK_IDS[item.id],
      state: achieved ? "achieved" : !registered ? "locked" : expired ? "missed" : "in-progress",
      achieved,
      deadline,
      remainingMs: deadline == null ? null : Math.max(0, deadline - nowMs),
      directProgress: Math.min(directs, item.directCount),
      pendingCents: cents(rankPending[index]),
      checks: [
        { id: "self", label: `Self stake of ${formatCents(item.selfStakeCents)} or more`, met: selfMet || achieved },
        { id: "directs", label: `${item.directCount} directs staking ${formatCents(item.directStakeCents)}+`, met: achieved || directs >= item.directCount, progress: `${Math.min(directs, item.directCount)}/${item.directCount}` },
        { id: "window", label: `Within ${item.windowHours} hours of first stake`, met: achieved || (!expired && registered), pending: !achieved && !expired },
      ],
    };
  });
  const currentRank = [...rankList].reverse().find((item) => item.achieved) ?? null;
  const nextRank = rankList.find((item) => !item.achieved && item.state === "in-progress") ?? null;

  /* Referrals */
  const directRewards = ledger.filter((row) => row.category === "direct_reward");
  const registeredAt = new Map(logs.filter((log) => log.eventName === "ReferralRegistered").map((log) => [getAddress(log.args.user), iso(log.at)]));
  const directs = directAddresses.map((direct, index) => {
    const info = directPositions[index];
    const rewardsFrom = directRewards.filter((row) => row.sourceId === direct);
    return {
      id: direct,
      alias: shortAddress(direct),
      joinedAt: registeredAt.get(direct),
      stakedAt: iso(info.firstStakeAt),
      stakeCents: cents(info.activeGross),
      status: info.active ? "active" : "closed",
      reward: rewardsFrom.length ? { id: rewardsFrom[0].id, cents: sum(rewardsFrom), status: "completed" } : null,
    };
  });

  /* Team */
  const node = (id, alias, joinedAt, verification, stakeEligibility, rankName, children = []) => ({ id, alias, joinedAt, verification, stakeEligibility, rank: rankName, children });
  const tree = {
    root: node(
      address,
      target ? shortAddress(address) : "You",
      iso(position.firstStakeAt),
      "self",
      active ? `${formatCents(active.amountCents)} active stake` : "No active stake",
      currentRank?.name ?? "No rank yet",
      directs.map((direct) => node(direct.id, direct.alias, direct.joinedAt, direct.status, direct.status === "active" ? `${formatCents(direct.stakeCents)} stake` : "Stake closed", "Level 1")),
    ),
    upline: referral.referrer !== zeroAddress ? [node(referral.referrer, shortAddress(referral.referrer), null, "active", "Your referrer", "Referrer")] : [],
  };

  const withdrawalBlocker = paused
    ? "The contract is paused by the operator."
    : claimableCents === 0
      ? "No direct or up/down rewards to withdraw yet."
      : rewards.remainingCapability === 0n
        ? "Your reward capability is used up. Open a new stake to keep withdrawing."
        : availableCents < planConfig.withdrawal.minCents
          ? `At least ${formatCents(planConfig.withdrawal.minCents)} must be available to withdraw.`
          : null;

  const upDownRows = ledger.filter((row) => row.category === "updown_reward");

  return {
    source: "chain",
    serverTime: new Date(nowMs).toISOString(),
    planVersion: planConfig.version,
    network: { chainId: chain.id, name: chain.name, contract: stakingAddress, explorerUrl, historyPartial: partial, paused },
    member: {
      id: shortAddress(address),
      displayName: displayName(address),
      referralCode: address,
      walletAddress: address,
      joinedAt: iso(position.firstStakeAt) ?? new Date(nowMs).toISOString(),
      firstStakeAt: iso(position.firstStakeAt),
      firstStakeCents: ownWindowCents || null,
      referrer: referral.referrer !== zeroAddress ? referral.referrer : null,
      suggestedReferrer: registered || target ? null : storedReferrer(),
    },
    stake: {
      active,
      pending: null,
      lastAmountCents: lastCents,
      history,
      canStake: !registered && !paused,
      restake: {
        allowed: registered && !paused,
        required: registered && !position.active,
        mode: position.active ? "restake" : "renew",
        minCents: Math.max(planConfig.stake.minCents, lastCents ?? planConfig.stake.minCents),
        maxCents: planConfig.stake.maxCents,
        reason: !registered ? "Restaking needs an existing stake." : paused ? "The contract is paused by the operator." : null,
      },
    },
    balances,
    capability,
    upDown: {
      tier,
      perRecipientCents: position.active ? upDownPerRecipientCents(cents(position.activeGross)) : 0,
      poolCents: position.active ? upDownPoolCents(cents(position.activeGross)) : 0,
      upline: { positions: tier?.upline ?? 0, available: Number(uplineCount), eligible: eligibleUp },
      downline: { positions: tier?.downline ?? 0, available: Number(downlineCount), eligible: eligibleDown },
      receivedCents: sum(upDownRows),
      payouts: upDownRows,
    },
    daily: {
      rows: income.rows.map((row) => ({ ...row, claimedCents: null })),
      totalCents,
      claimableCents: pendingCents,
      pendingDays,
      // The contract stores the end of the last paid day, which can be earlier than the claim transaction.
      lastClaimAt: nextClaimMs ? new Date(nextClaimMs - dayMs).toISOString() : null,
      nextClaimAt: nextClaimMs ? new Date(nextClaimMs).toISOString() : null,
      windowOpen: windowOpenDaily,
      canClaim: dailyBlocker == null,
      blocker: dailyBlocker,
      claimedTotalCents: sum(dailyRows),
      poolCents: cents(dailyPool),
    },
    ranks: {
      list: rankList,
      current: currentRank?.id ?? null,
      next: nextRank?.id ?? null,
      history: ledger.filter((row) => row.category === "rank_reward"),
      claimable: !paused,
    },
    referrals: {
      directs,
      total: directs.length,
      active: directs.filter((direct) => direct.status === "active").length,
      completedRewardsCents: sum(directRewards),
      pendingRewardsCents: 0,
    },
    team: {
      levels: counts.map((count, index) => ({ level: index + 1, members: count, active: count })),
      totalMembers: counts.reduce((a, b) => a + b, 0),
      activeMembers: counts.reduce((a, b) => a + b, 0),
      upline: { count: Number(uplineCount), active: eligibleUp },
      tree,
      line: {
        position: ownPosition,
        active: position.active,
        tier,
        up: upLine.members,
        down: downLine.members,
        upCount: Number(uplineCount),
        downCount: Number(downlineCount),
      },
    },
    withdrawal: { hasPending: false, blocker: withdrawalBlocker },
    communityFund: { contributedCents: 0, rows: [], supported: false },
    ledger,
    notifications: notificationsFrom(logs, unit),
  };
}

function ledgerClosedAt(logs) {
  const closed = logs.filter((log) => log.eventName === "StakeCapabilityCompleted").at(-1);
  return closed ? iso(closed.at) : null;
}

/* ───────── Request router (same route names as the development ledger) ───────── */

function saveProfile({ displayName: name }) {
  const value = String(name ?? "").trim();
  if (value.length < 2 || value.length > 48) throw new ApiError("invalid_name", "Use 2 to 48 characters.", 422);
  const { address: currentAddress } = walletState();
  if (!currentAddress) throw new ApiError("wallet_disconnected", "Connect your wallet first.", 401);
  try {
    localStorage.setItem(`${nameKey}:${currentAddress}`, value);
  } catch {
    throw new ApiError("storage", "This browser blocked local storage, so the name can't be saved.", 0);
  }
  return getAccount().then((account) => ({ ok: true, account }));
}

/* ───────── Admin overview (read-only) ───────── */

/** The contract owner. The dashboard treats it as an admin; it grants nothing on chain. */
async function getOwner() {
  requireConfig();
  return getAddress(await read("owner"));
}

/**
 * Every member, from the contract's global line: the default user holds position 1 and its downline
 * is everyone who joined after it, in order. Only view calls are used, so it works on RPCs that
 * prune or refuse event logs.
 */
async function listMembers() {
  const { unit } = await getStatics();
  const root = getAddress(await read("defaultUser"));
  const count = Number(await read("getDownlineCount", [root]));
  const rest = Array.from({ length: count }, () => null);
  await runLimited(
    rest.map((_, index) => index),
    8,
    async (index) => (rest[index] = getAddress(await read("getDownlineRecipient", [root, BigInt(index)]))),
  );
  const addresses = [root, ...rest];

  const details = new Map();
  await runLimited(addresses, 8, async (address) => {
    const [position, referral] = await Promise.all([read("getUserStake", [address]), read("getReferralInfo", [address])]);
    details.set(address, { position, referral });
  });
  return {
    partial: false,
    members: addresses.map((address) => {
      const { position, referral } = details.get(address);
      return {
        id: address,
        address,
        position: Number(referral.globalPosition),
        referrer: referral.referrer === zeroAddress ? null : getAddress(referral.referrer),
        firstStakeAt: iso(position.firstStakeAt),
        active: position.active,
        activeCents: unitsToCents(position.activeGross, unit),
        totalCents: unitsToCents(position.totalQualifyingGross, unit),
      };
    }),
  };
}

/** Whether the address has joined (holds a place on the global line), without loading its history. */
async function memberExists({ address }) {
  if (!addressPattern.test(String(address ?? ""))) throw new ApiError("invalid_address", "Enter a valid wallet address (0x followed by 40 hex characters).", 422);
  requireConfig();
  return (await read("globalPosition", [getAddress(address)])) > 0n;
}

function accountOf({ address }) {
  if (!addressPattern.test(String(address ?? ""))) throw new ApiError("invalid_address", "Enter a valid wallet address (0x followed by 40 hex characters).", 422);
  return getAccount(address);
}

const routes = {
  account: () => getAccount(),
  owner: () => getOwner(),
  members: () => listMembers(),
  memberExists: ({ body }) => memberExists(body ?? {}),
  accountOf: ({ body }) => accountOf(body ?? {}),
  stake: ({ body, idempotencyKey, onProgress }) => stakeTx(body ?? {}, idempotencyKey, "stake", onProgress),
  restake: ({ body, idempotencyKey, onProgress }) => stakeTx(body ?? {}, idempotencyKey, "restake", onProgress),
  claim: ({ idempotencyKey }) => claimDailyTx(idempotencyKey),
  claimRank: ({ body, idempotencyKey }) => claimRankTx(body ?? {}, idempotencyKey),
  withdraw: ({ body, idempotencyKey }) => withdrawTx(body ?? {}, idempotencyKey),
  profile: ({ body }) => saveProfile(body ?? {}),
};

export async function handle(route, args = {}) {
  const handler = routes[route.name];
  if (!handler) throw new ApiError("not_found", "Unknown request.", 404);
  try {
    return await handler(args);
  } catch (error) {
    throw toApiError(error);
  }
}
