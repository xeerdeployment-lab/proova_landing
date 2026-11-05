#!/usr/bin/env node
/**
 * Seeds a referral chain on the ProovaStaking deployment (testnet tooling).
 *
 *   root referrer ← user 1 ← user 2 ← user 3 ← … ← user N
 *
 * Accounts come from SEED_MNEMONIC: index 0 is the funder, indexes 1..N are the users. For each user
 * the funder sends the stake's USDT and enough BNB for gas, then the user approves exactly that
 * amount and calls `stake(amount, referrer)` with the previous user as referrer (user 1 uses --root).
 *
 * Sequential by design: a referrer must already be registered on-chain before anyone can stake
 * under it. Resumable: users already registered are skipped, so a rerun continues where it stopped.
 *
 * Usage:
 *   npm run seed:chain -- --dry-run          plan only, sends nothing
 *   npm run seed:chain                       80 users, 120 USDT each, root 0xcCeD…8509
 *   npm run seed:chain -- --count 5 --amount 60 --root 0x…
 *
 * Reads .env.local: SEED_MNEMONIC, VITE_CHAIN_ID, VITE_RPC_URL, VITE_STAKING_ADDRESS.
 * Refuses BNB Smart Chain mainnet unless --allow-mainnet is passed.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  formatEther,
  formatUnits,
  getAddress,
  http,
  isAddressEqual,
  parseAbi,
  toHex,
  zeroAddress,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { bsc, bscTestnet } from "viem/chains";
import { stakingAbi } from "../src/contracts/proovaStaking.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = resolve(root, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

/* ───────── Arguments ───────── */

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : fallback;
};

const COUNT = Number(option("count", 80));
const START = Number(option("start", 1));
const AMOUNT_WHOLE = Number(option("amount", 120));
const ROOT = getAddress(option("root", "0xcCeDBdFf0259Bf2791F049ABf59071c875A18509"));
const EXPECTED_FUNDER = option("funder", "0xC7e8433D4B23fe4d9795786815dfA94608A39e44");
const DRY_RUN = flag("dry-run");
// An explicit --root starts a fresh chain under it; otherwise a run starting past index 1 continues the previous one.
const CHAIN_FROM_ROOT = START === 1 || argv.includes("--root");
const OUT_NAME = option("out", null);
const WITH_KEYS = flag("with-keys");
// Gas reserved per user before the exact stake estimate is known (approve + a deep up/down stake).
const GAS_BUDGET = BigInt(option("gas-budget", 3_500_000));

const mnemonic = process.env.SEED_MNEMONIC?.trim();
const chainId = Number(process.env.VITE_CHAIN_ID || 97);
const rpcUrl = process.env.VITE_RPC_URL || (chainId === 97 ? "https://bsc-testnet-rpc.publicnode.com" : undefined);
const stakingAddress = process.env.VITE_STAKING_ADDRESS;

function fail(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

if (!mnemonic) fail("SEED_MNEMONIC is not set in .env.local.");
if (!stakingAddress) fail("VITE_STAKING_ADDRESS is not set in .env.local.");
if (!Number.isInteger(COUNT) || COUNT < 1 || !Number.isInteger(START) || START < 1) fail("--count and --start must be positive integers.");
if (!Number.isInteger(AMOUNT_WHOLE) || AMOUNT_WHOLE < 30 || AMOUNT_WHOLE > 1200 || AMOUNT_WHOLE % 10) fail("--amount must be 30–1200 in steps of 10 (contract rule).");
const chain = { [bsc.id]: bsc, [bscTestnet.id]: bscTestnet }[chainId];
if (!chain) fail(`Unsupported chain ${chainId}.`);
if (chain.id === bsc.id && !flag("allow-mainnet")) fail("Refusing to run on BNB Smart Chain mainnet without --allow-mainnet.");

/* ───────── Clients ───────── */

const tokenAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function symbol() view returns (string)",
]);

const transport = http(rpcUrl, { retryCount: 5, retryDelay: 750 });
const publicClient = createPublicClient({ chain, transport });
const walletFor = (account) => createWalletClient({ account, chain, transport });

const funder = mnemonicToAccount(mnemonic, { addressIndex: 0 });
if (EXPECTED_FUNDER && !isAddressEqual(funder.address, EXPECTED_FUNDER)) {
  fail(`Mnemonic account 0 is ${funder.address}, not the expected funder ${EXPECTED_FUNDER}. Pass --funder to override.`);
}
const users = Array.from({ length: COUNT }, (_, offset) => mnemonicToAccount(mnemonic, { addressIndex: START + offset }));

const staking = { address: getAddress(stakingAddress), abi: stakingAbi };
const read = (functionName, args = []) => publicClient.readContract({ ...staking, functionName, args });

/* ───────── Helpers ───────── */

function explain(error) {
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert?.data?.errorName) return `${revert.data.errorName}(${(revert.data.args ?? []).join(", ")})`;
    const holder = error.walk((e) => typeof (e?.data?.data ?? e?.data) === "string");
    const data = holder && (holder.data?.data ?? holder.data);
    if (typeof data === "string" && data.length >= 10) {
      try {
        const decoded = decodeErrorResult({ abi: stakingAbi, data });
        return `${decoded.errorName}(${(decoded.args ?? []).join(", ")})`;
      } catch {
        // fall through to the short message
      }
    }
    return error.shortMessage;
  }
  return error?.message ?? String(error);
}

async function sendAndWait(label, sendTx) {
  const hash = await sendTx();
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`${label} reverted (${hash})`);
  return hash;
}

const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

/* ───────── Plan ───────── */

const [unit, decimals, token, paused, gasPrice] = await Promise.all([read("unit"), read("tokenDecimals"), read("usdt"), read("paused"), publicClient.getGasPrice()]);
const amount = BigInt(AMOUNT_WHOLE) * unit;
const symbol = await publicClient.readContract({ address: token, abi: tokenAbi, functionName: "symbol" }).catch(() => "USDT");
const fmt = (units) => `${formatUnits(units, Number(decimals))} ${symbol}`;
const bnbPerUser = (GAS_BUDGET * gasPrice * 12n) / 10n;

if (paused) fail("The staking contract is paused.");
const rootStake = await read("getUserStake", [ROOT]);
if (rootStake.firstStakeAt === 0n) fail(`Root referrer ${ROOT} hasn't staked, so it can't refer anyone.`);

const states = await Promise.all(
  users.map(async (user) => {
    const [stake, referral, usdt, bnb] = await Promise.all([
      read("getUserStake", [user.address]),
      read("getReferralInfo", [user.address]),
      publicClient.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [user.address] }),
      publicClient.getBalance({ address: user.address }),
    ]);
    return { registered: stake.firstStakeAt > 0n, referrer: referral.referrer, usdt, bnb };
  }),
);

const pending = states.map((state, i) => ({ ...state, i })).filter((state) => !state.registered);
const usdtNeeded = pending.reduce((sum, state) => sum + (state.usdt >= amount ? 0n : amount - state.usdt), 0n);
const bnbNeeded = pending.reduce((sum, state) => sum + (state.bnb >= bnbPerUser ? 0n : bnbPerUser - state.bnb), 0n) + 200_000n * gasPrice * BigInt(pending.length);
const [funderUsdt, funderBnb] = await Promise.all([
  publicClient.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [funder.address] }),
  publicClient.getBalance({ address: funder.address }),
]);

console.log(`
PROOVA referral-chain seeder — ${chain.name} (${chain.id})
  staking contract  ${staking.address}
  token             ${token} (${symbol})
  funder (index 0)  ${funder.address}   ${fmt(funderUsdt)} · ${formatEther(funderBnb)} BNB
  root referrer     ${ROOT}
  users             index ${START}–${START + COUNT - 1}: ${COUNT} total, ${pending.length} still to stake
  stake per user    ${fmt(amount)}
  gas price         ${formatUnits(gasPrice, 9)} gwei · BNB reserved per user ≈ ${formatEther(bnbPerUser)}
  funder must send  ${fmt(usdtNeeded)} · ≈ ${formatEther(bnbNeeded)} BNB (incl. its own gas)
`);

if (usdtNeeded > funderUsdt) fail(`Funder has ${fmt(funderUsdt)} but ${fmt(usdtNeeded)} is needed.`);
if (bnbNeeded > funderBnb) fail(`Funder has ${formatEther(funderBnb)} BNB but ≈ ${formatEther(bnbNeeded)} BNB is needed.`);

if (DRY_RUN) {
  users.forEach((user, i) => {
    const referrer = i === 0 && CHAIN_FROM_ROOT ? ROOT : i === 0 ? mnemonicToAccount(mnemonic, { addressIndex: START - 1 }).address : users[i - 1].address;
    console.log(`  #${String(START + i).padStart(2)} ${user.address}  ← ${short(referrer)}  ${states[i].registered ? "already staked — skip" : "will stake"}`);
  });
  console.log("\nDry run: nothing was sent.");
  process.exit(0);
}

/* ───────── Run ───────── */

const outDir = resolve(root, "scripts", "seed-output");
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, OUT_NAME ?? `referral-chain-${chain.id}.json`);
const log = [];
const save = () => writeFileSync(outFile, JSON.stringify({ chainId: chain.id, contract: staking.address, root: ROOT, amount: AMOUNT_WHOLE, users: log }, null, 2));

const funderWallet = walletFor(funder);
const started = Date.now();

for (let i = 0; i < users.length; i++) {
  const index = START + i;
  const user = users[i];
  const referrer = i === 0 && CHAIN_FROM_ROOT ? ROOT : i === 0 ? mnemonicToAccount(mnemonic, { addressIndex: index - 1 }).address : users[i - 1].address;
  const entry = { index, address: user.address, ...(WITH_KEYS && { privateKey: toHex(user.getHdKey().privateKey) }), referrer, txs: {} };
  log.push(entry);
  const prefix = `#${String(index).padStart(2)} ${short(user.address)} ← ${short(referrer)}`;

  try {
    // Re-read: the previous iteration may have changed this wallet's state.
    const stake = await read("getUserStake", [user.address]);
    if (stake.firstStakeAt > 0n) {
      const { referrer: actual } = await read("getReferralInfo", [user.address]);
      entry.status = "already-staked";
      entry.referrer = actual === zeroAddress ? null : actual;
      console.log(`${prefix}  already staked${isAddressEqual(actual, referrer) ? "" : ` (referrer is ${short(actual)})`} — skip`);
      save();
      continue;
    }
    const referrerStake = await read("getUserStake", [referrer]);
    if (referrerStake.firstStakeAt === 0n) throw new Error(`referrer ${referrer} isn't registered yet`);

    const userWallet = walletFor(user);

    // 1. USDT for the stake.
    const usdt = await publicClient.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [user.address] });
    if (usdt < amount) {
      entry.txs.fundUsdt = await sendAndWait("USDT transfer", () =>
        funderWallet.writeContract({ address: token, abi: tokenAbi, functionName: "transfer", args: [user.address, amount - usdt] }),
      );
    }

    // 2. BNB for approve + stake.
    let bnb = await publicClient.getBalance({ address: user.address });
    if (bnb < bnbPerUser) {
      entry.txs.fundBnb = await sendAndWait("BNB transfer", () => funderWallet.sendTransaction({ to: user.address, value: bnbPerUser - bnb }));
    }

    // 3. Approve exactly the stake amount.
    const allowance = await publicClient.readContract({ address: token, abi: tokenAbi, functionName: "allowance", args: [user.address, staking.address] });
    if (allowance < amount) {
      entry.txs.approve = await sendAndWait("approve", () => userWallet.writeContract({ address: token, abi: tokenAbi, functionName: "approve", args: [staking.address, amount] }));
    }

    // 4. Stake. The estimate is exact now that the allowance exists; top up gas if the deep
    //    up/down payout needs more than the reserve.
    const { request } = await publicClient.simulateContract({ ...staking, account: user, functionName: "stake", args: [amount, referrer] });
    const gas = await publicClient.estimateContractGas({ ...staking, account: user, functionName: "stake", args: [amount, referrer] });
    const gasLimit = (gas * 13n) / 10n;
    // Testnet gas prices jump between blocks. The price is fixed once and the stake is sent at
    // exactly that price, so the BNB topped up below always covers it.
    const price = await publicClient.getGasPrice();
    bnb = await publicClient.getBalance({ address: user.address });
    const required = (gasLimit * price * 12n) / 10n;
    if (bnb < required) {
      entry.txs.topUpBnb = await sendAndWait("BNB top-up", () => funderWallet.sendTransaction({ to: user.address, value: required - bnb }));
    }
    entry.txs.stake = await sendAndWait("stake", () => userWallet.writeContract({ ...request, gas: gasLimit, gasPrice: price }));

    const after = await read("getUserStake", [user.address]);
    if (after.firstStakeAt === 0n) throw new Error("stake confirmed but the wallet isn't registered");
    entry.status = "staked";
    entry.gasUsed = gas.toString();
    console.log(`${prefix}  staked ${fmt(amount)}  (stake gas ${gas})  ${entry.txs.stake}`);
    save();
  } catch (error) {
    entry.status = "failed";
    entry.error = explain(error);
    save();
    console.error(`${prefix}  FAILED: ${entry.error}`);
    fail(`Stopped at user #${index}: later users would have no registered referrer. Fix the cause and rerun — finished users are skipped.`);
  }
}

const done = log.filter((entry) => entry.status === "staked").length;
console.log(`\n✔ Done in ${Math.round((Date.now() - started) / 1000)}s: ${done} staked, ${log.length - done} skipped. Log: ${outFile}`);
