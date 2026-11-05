import { getAddress, toHex } from "viem";
import { chain, chainId, explorerUrl, rpcUrl, walletConnectProjectId } from "./chainConfig";
import { ApiError } from "./errors";

/**
 * Wallet connection: one active EIP-1193 provider, either the browser's injected wallet or a
 * WalletConnect session (QR code / mobile wallet). Holds only the connected address and chain id;
 * no keys, no auth. The only thing stored is which connector to reconnect next visit.
 */

const preferenceKey = "proova.walletConnector";

let provider = null;
let connector = null;
let address = null;
let currentChainId = null;
let walletConnect = null;
let detach = () => {};
const listeners = new Set();

const injected = () => (typeof window === "undefined" ? undefined : window.ethereum);

function injectedName() {
  const wallet = injected();
  if (wallet?.isTrust || wallet?.isTrustWallet) return "Trust Wallet";
  if (wallet?.isCoinbaseWallet) return "Coinbase Wallet";
  if (wallet?.isMetaMask) return "MetaMask";
  return "Browser wallet";
}

export function connectors() {
  return [
    { id: "injected", name: injectedName(), available: Boolean(injected()), hint: "Install MetaMask or Trust Wallet, or open this page in your wallet's browser." },
    { id: "walletconnect", name: "WalletConnect", available: Boolean(walletConnectProjectId), hint: "Scan a QR code with a mobile wallet. Not configured for this site." },
  ];
}

export const walletState = () => ({ address, connector, chainId: currentChainId, onTargetChain: currentChainId === chainId });

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const emit = (event) => listeners.forEach((listener) => listener({ ...event, state: walletState() }));

function remember(kind) {
  try {
    if (kind) localStorage.setItem(preferenceKey, kind);
    else localStorage.removeItem(preferenceKey);
  } catch {
    // Without storage the member simply reconnects next visit.
  }
}

function remembered() {
  try {
    return localStorage.getItem(preferenceKey);
  } catch {
    return null;
  }
}

function reset() {
  detach();
  detach = () => {};
  provider = null;
  connector = null;
  address = null;
  currentChainId = null;
}

function attach(next) {
  detach();
  const onAccounts = (accounts) => {
    const previous = address;
    address = accounts?.[0] ? getAddress(accounts[0]) : null;
    if (!address) {
      reset();
      remember(null);
      emit({ type: "disconnected" });
    } else if (previous && previous !== address) {
      emit({ type: "accountChanged", previous });
    }
  };
  const onChain = (id) => {
    currentChainId = Number(id);
    emit({ type: "chainChanged" });
  };
  const onDisconnect = () => {
    // Injected wallets also fire `disconnect` when they lose their own RPC; only a WalletConnect
    // disconnect ends the session.
    if (connector !== "walletconnect") return;
    reset();
    remember(null);
    emit({ type: "disconnected" });
  };
  next.on?.("accountsChanged", onAccounts);
  next.on?.("chainChanged", onChain);
  next.on?.("disconnect", onDisconnect);
  detach = () => {
    next.removeListener?.("accountsChanged", onAccounts);
    next.removeListener?.("chainChanged", onChain);
    next.removeListener?.("disconnect", onDisconnect);
  };
}

async function walletConnectProvider() {
  if (!walletConnectProjectId) throw new ApiError("walletconnect_unconfigured", "WalletConnect isn't configured for this site.", 0);
  if (walletConnect) return walletConnect;
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  walletConnect = await EthereumProvider.init({
    projectId: walletConnectProjectId,
    optionalChains: [chainId],
    rpcMap: { [chainId]: rpcUrl },
    showQrModal: true,
    metadata: {
      name: "PROOVA",
      description: "PROOVA staking dashboard",
      url: window.location.origin,
      icons: [`${window.location.origin}/favicon.svg`],
    },
  });
  return walletConnect;
}

async function adopt(next, kind) {
  const accounts = await next.request({ method: "eth_accounts" });
  if (!accounts?.[0]) return null;
  provider = next;
  connector = kind;
  address = getAddress(accounts[0]);
  currentChainId = Number(await next.request({ method: "eth_chainId" }));
  remember(kind);
  attach(next);
  return walletState();
}

const rejected = (error) => error?.code === 4001 || /reject|denied|cancel|closed|reset/i.test(error?.message ?? "");

/** Opens the wallet's connection prompt (or the WalletConnect QR modal). */
export async function connect(kind = "injected") {
  try {
    if (kind === "walletconnect") {
      const next = await walletConnectProvider();
      if (!next.session) await next.connect();
      const state = await adopt(next, kind);
      if (state) return state;
    } else {
      const next = injected();
      if (!next) throw new ApiError("no_wallet", "No browser wallet was found. Install MetaMask or Trust Wallet, or use WalletConnect.", 0);
      await next.request({ method: "eth_requestAccounts" });
      const state = await adopt(next, kind);
      if (state) return state;
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (rejected(error)) throw new ApiError("rejected", "The connection request was declined in the wallet.", 0);
    throw new ApiError("connect_failed", error?.message ?? "The wallet could not be connected.", 0);
  }
  throw new ApiError("wallet_disconnected", "The wallet didn't share an account.", 0);
}

/** Reconnects silently to the connector used last time, without opening any prompt. */
export async function restore() {
  const kind = remembered();
  try {
    if (kind === "walletconnect" && walletConnectProjectId) {
      const next = await walletConnectProvider();
      return next.session ? await adopt(next, kind) : null;
    }
    if (kind === "injected" && injected()) return await adopt(injected(), kind);
  } catch {
    // A stale session just means connecting again.
  }
  return null;
}

/**
 * Logs the wallet out of this site: ends a WalletConnect session, or asks an injected wallet to
 * revoke this site's account access (EIP-2255 `wallet_revokePermissions`; MetaMask and others
 * support it). Wallets without that method keep their site permission, but this site forgets the
 * connection and won't reconnect until the member connects again.
 */
export async function disconnect() {
  const previous = { provider, connector };
  reset();
  remember(null);
  if (previous.connector === "walletconnect") {
    await walletConnect?.disconnect().catch(() => {});
  } else if (previous.provider) {
    await previous.provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
  }
  emit({ type: "disconnected" });
}

export function getProvider() {
  if (!provider || !address) throw new ApiError("wallet_disconnected", "Connect your wallet to continue.", 401);
  return provider;
}

/** Asks the wallet to switch to the configured chain, adding it first if the wallet doesn't know it. */
export async function ensureNetwork() {
  const active = getProvider();
  const target = toHex(chainId);
  if (Number(await active.request({ method: "eth_chainId" })) === chainId) {
    currentChainId = chainId;
    return;
  }
  try {
    await active.request({ method: "wallet_switchEthereumChain", params: [{ chainId: target }] });
  } catch (error) {
    if (error?.code === 4001) throw new ApiError("rejected", `The switch to ${chain.name} was declined in the wallet.`, 0);
    if (error?.code !== 4902) throw new ApiError("wrong_network", `Switch your wallet to ${chain.name} to continue.`, 0);
    await active
      .request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: target, chainName: chain.name, nativeCurrency: chain.nativeCurrency, rpcUrls: [rpcUrl], blockExplorerUrls: explorerUrl ? [explorerUrl] : undefined }],
      })
      .catch((addError) => {
        throw addError?.code === 4001 ? new ApiError("rejected", `Adding ${chain.name} was declined in the wallet.`, 0) : new ApiError("wrong_network", `Switch your wallet to ${chain.name} to continue.`, 0);
      });
  }
  currentChainId = Number(await active.request({ method: "eth_chainId" }));
  if (currentChainId !== chainId) throw new ApiError("wrong_network", `Switch your wallet to ${chain.name} to continue.`, 0);
}
