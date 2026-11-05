import { ApiError } from "./errors";

/**
 * Member API client.
 *
 * - `VITE_STAKING_ADDRESS` set: every read comes from the ProovaStaking contract and every action
 *   is a transaction signed in the member's wallet (`./chain`).
 * - `VITE_API_URL` set: every call goes to that backend, which owns balances, eligibility and
 *   settlement. Auth rides on the session cookie.
 * - Development build without either: calls go to the in-browser development ledger, which runs
 *   the same plan engine and labels everything as demo data. It is never bundled for production.
 * - Production build without either: the dashboard reports that it is not connected rather than
 *   showing invented figures.
 */
const baseUrl = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");
const stakingAddress = import.meta.env.VITE_STAKING_ADDRESS ?? "";

export const dataSource = stakingAddress ? "chain" : baseUrl ? "api" : import.meta.env.DEV ? "demo" : "offline";

const chainNames = { 56: "BNB Smart Chain", 97: "BSC Testnet" };
const chainId = Number(import.meta.env.VITE_CHAIN_ID || 56);
export const networkName = import.meta.env.VITE_CHAIN_NAME || chainNames[chainId] || `Chain ${chainId}`;

let devLedger = null;
async function dev() {
  if (!import.meta.env.DEV) throw new ApiError("offline", "The member API is not configured.", 503);
  devLedger ??= await import("./devLedger");
  return devLedger;
}

let chainModule = null;
async function onChain() {
  chainModule ??= await import("./chain");
  return chainModule;
}

async function http(path, { method = "GET", body, idempotencyKey } = {}) {
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("network", "We couldn't reach the server. Check your connection and try again.", 0);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(payload?.code ?? "server", payload?.message ?? "The request could not be completed.", response.status);
  }
  return payload;
}

async function call(route, args) {
  if (dataSource === "offline") throw new ApiError("offline", "The member API is not configured for this build.", 503);
  if (dataSource === "demo") return (await dev()).handle(route, args);
  if (dataSource === "chain") return (await onChain()).handle(route, args);
  // `onProgress` is an in-page callback for wallet steps; it is never sent to a server.
  return http(route.path, { method: route.method, body: args?.body, idempotencyKey: args?.idempotencyKey });
}

const accountRoute = { name: "account", method: "GET", path: "/me/account" };
let primedAccount = null;

/**
 * Starts the account request during page load, before the dashboard has mounted. The first
 * getAccount() call takes over that in-flight request; it is never reused after that, so every
 * later read (refresh, polling, retry) goes back to the server.
 */
export function primeAccount() {
  // On-chain, the account loads only after the wallet has signed in.
  if (dataSource === "offline" || dataSource === "chain" || primedAccount) return;
  primedAccount = call(accountRoute);
  primedAccount.catch(() => {});
}

export const api = {
  getAccount: () => {
    const primed = primedAccount;
    primedAccount = null;
    return primed ?? call(accountRoute);
  },
  stake: ({ amountCents, referrer, idempotencyKey, onProgress }) =>
    call({ name: "stake", method: "POST", path: "/me/stakes" }, { body: { amountCents, referrer }, idempotencyKey, onProgress }),
  restake: ({ amountCents, idempotencyKey, onProgress }) =>
    call({ name: "restake", method: "POST", path: "/me/restakes" }, { body: { amountCents }, idempotencyKey, onProgress }),
  claimDailyIncome: ({ idempotencyKey }) =>
    call({ name: "claim", method: "POST", path: "/me/daily-income/claims" }, { idempotencyKey }),
  claimRankReward: ({ rank, idempotencyKey }) =>
    call({ name: "claimRank", method: "POST", path: "/me/rank-rewards/claims" }, { body: { rank }, idempotencyKey }),
  withdraw: ({ amountCents, idempotencyKey }) =>
    call({ name: "withdraw", method: "POST", path: "/me/withdrawals" }, { body: { amountCents }, idempotencyKey }),
  updateProfile: ({ displayName }) =>
    call({ name: "profile", method: "PATCH", path: "/me/profile" }, { body: { displayName } }),
};

/**
 * Read-only overview: read any member's account without acting for them. Only the on-chain source
 * can do this, because every contract view is public; the member API has no such endpoints. The
 * member directory is additionally limited to admin wallets.
 */
export const overviewSupported = dataSource === "chain";
// Extra admin wallets besides the contract owner. Public in the bundle, and only a UI gate.
const extraAdmins = (import.meta.env.VITE_ADMIN_WALLETS ?? "")
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);

async function admin(route, args) {
  if (!overviewSupported) throw new ApiError("unsupported", "Overview mode needs the on-chain data source.", 501);
  return (await onChain()).handle(route, args);
}

export const adminApi = {
  isAdmin: async (address) => {
    if (!overviewSupported || !address) return false;
    if (extraAdmins.includes(address.toLowerCase())) return true;
    const owner = await admin({ name: "owner" });
    return owner.toLowerCase() === address.toLowerCase();
  },
  members: () => admin({ name: "members" }),
  memberExists: (address) => admin({ name: "memberExists" }, { body: { address } }),
  getAccountOf: (address) => admin({ name: "accountOf" }, { body: { address } }),
};

/** Development-ledger controls. Unavailable outside demo mode. */
export const demoTools = {
  reset: async (scenario) => (await dev()).reset(scenario),
  advanceClock: async (hours) => (await dev()).advanceClock(hours),
  scenarios: async () => (await dev()).scenarios,
};

/** Wallet connection and sign-in modules, loaded only when the on-chain source is used. */
let walletModules = null;
export function loadWallet() {
  walletModules ??= Promise.all([import("./wallet"), import("./walletAuth")]).then(([wallet, auth]) => ({ wallet, auth }));
  walletModules.catch(() => {
    walletModules = null;
  });
  return walletModules;
}

export function newIdempotencyKey() {
  return crypto.randomUUID();
}
