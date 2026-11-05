import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadWallet, networkName } from "../services/api";
import { ApiError } from "../services/errors";
import { WalletAuthContext } from "./wallet-auth-context";

/**
 * Wallet connection and Sign-In with Ethereum for the on-chain dashboard.
 *
 * Status, in flow order:
 * - idle / restoring    wallet modules not loaded yet / silently reconnecting the last wallet
 * - disconnected        no wallet connected
 * - connecting          the wallet's connect prompt or the WalletConnect QR modal is open
 * - wrong-network       connected, but the wallet is on another chain
 * - connected           connected on the right chain, not signed in yet
 * - awaiting-signature  the sign-in message is open in the wallet
 * - verifying           the signature is being checked
 * - authenticated       signed in for this tab (in memory only — a reload asks for a new signature)
 * - rejected | invalid | expired | account-changed | error   recoverable failures
 *
 * The session is a UI gate. It is never used as permission for a transaction: every stake, claim
 * and withdrawal is approved separately in the wallet and authorised by the contract.
 */

function statusFor(error) {
  switch (error?.code) {
    case "rejected":
      return "rejected";
    case "invalid_signature":
      return "invalid";
    case "expired":
      return "expired";
    case "wrong_network":
      return "wrong-network";
    case "account_changed":
      return "account-changed";
    case "wallet_disconnected":
      return "disconnected";
    default:
      return "error";
  }
}

const initial = { status: "idle", wallet: null, session: null, message: null, error: null, connectors: [] };

export function WalletAuthProvider({ children }) {
  const [state, setState] = useState(initial);
  const modules = useRef(null);
  const preparing = useRef(null);

  const patch = useCallback((next) => setState((current) => ({ ...current, ...next })), []);

  const onWalletEvent = useCallback((event) => {
    const wallet = event.state;
    setState((current) => {
      if (event.type === "disconnected") return { ...current, status: "disconnected", wallet: null, session: null, message: null, error: null };
      if (event.type === "accountChanged") {
        const wasSignedIn = Boolean(current.session) || current.status === "authenticated";
        return { ...current, wallet, session: null, message: null, error: null, status: wasSignedIn ? "account-changed" : wallet.onTargetChain ? "connected" : "wrong-network" };
      }
      if (event.type === "chainChanged") {
        // Leaving the configured chain ends the session; coming back needs a fresh signature.
        if (!wallet.onTargetChain) return { ...current, wallet, session: null, message: null, status: "wrong-network" };
        return { ...current, wallet, status: current.status === "wrong-network" ? "connected" : current.status };
      }
      return current;
    });
  }, []);

  /** Loads the wallet modules (kept out of the landing bundle) and silently reconnects. */
  const prepare = useCallback(() => {
    preparing.current ??= (async () => {
      patch({ status: "restoring" });
      const loaded = await loadWallet();
      modules.current = loaded;
      loaded.wallet.subscribe(onWalletEvent);
      const restored = await loaded.wallet.restore();
      patch({
        connectors: loaded.wallet.connectors(),
        wallet: restored,
        status: restored ? (restored.onTargetChain ? "connected" : "wrong-network") : "disconnected",
      });
      return loaded;
    })().catch((error) => {
      preparing.current = null;
      patch({ status: "error", error });
      return null;
    });
    return preparing.current;
  }, [onWalletEvent, patch]);

  const signIn = useCallback(async () => {
    const loaded = modules.current ?? (await prepare());
    if (!loaded) return null;
    const { wallet, auth } = loaded;
    let current = wallet.walletState();
    if (!current.address) {
      patch({ status: "disconnected" });
      return null;
    }
    try {
      if (!current.onTargetChain) {
        await wallet.ensureNetwork();
        current = wallet.walletState();
      }
      const { message } = auth.buildSignInMessage({ address: current.address });
      patch({ status: "awaiting-signature", message, error: null, wallet: current });
      const signature = await auth.requestSignature({ message, address: current.address });
      if (wallet.walletState().address !== current.address) {
        throw new ApiError("account_changed", "The wallet switched accounts while signing. Sign in again.", 0);
      }
      patch({ status: "verifying" });
      const session = await auth.verifySignIn({ message, signature, address: current.address });
      patch({ status: "authenticated", session, message: null, error: null, wallet: wallet.walletState() });
      return session;
    } catch (error) {
      patch({ status: statusFor(error), error, message: null, session: null, wallet: wallet.walletState() });
      return null;
    }
  }, [patch, prepare]);

  /** Connect wallet → sign in, as one flow. Resolves to the session, or null. Never sends a transaction. */
  const connect = useCallback(
    async (kind) => {
      const loaded = modules.current ?? (await prepare());
      if (!loaded) return null;
      patch({ status: "connecting", error: null, session: null });
      try {
        patch({ wallet: await loaded.wallet.connect(kind) });
      } catch (error) {
        patch({ status: statusFor(error), error, wallet: null });
        return null;
      }
      return signIn();
    },
    [patch, prepare, signIn],
  );

  const switchNetwork = useCallback(async () => {
    const loaded = modules.current ?? (await prepare());
    if (!loaded) return;
    try {
      await loaded.wallet.ensureNetwork();
      patch({ status: "connected", error: null, wallet: loaded.wallet.walletState() });
    } catch (error) {
      patch({ status: statusFor(error) === "rejected" ? "wrong-network" : statusFor(error), error });
    }
  }, [patch, prepare]);

  const disconnect = useCallback(async () => {
    await modules.current?.wallet.disconnect();
    patch({ status: "disconnected", wallet: null, session: null, message: null, error: null });
  }, [patch]);

  // Sessions end on their own; the dashboard then asks for a new signature.
  const expiresAt = state.session?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return undefined;
    const id = window.setTimeout(() => patch({ status: "expired", session: null, error: null }), Math.max(0, new Date(expiresAt).getTime() - Date.now()));
    return () => window.clearTimeout(id);
  }, [expiresAt, patch]);

  const value = useMemo(
    () => ({
      networkName,
      status: state.status,
      authenticated: state.status === "authenticated" && Boolean(state.session),
      address: state.wallet?.address ?? null,
      chainId: state.wallet?.chainId ?? null,
      onTargetChain: Boolean(state.wallet?.onTargetChain),
      connector: state.wallet?.connector ?? null,
      connectors: state.connectors,
      session: state.session,
      message: state.message,
      error: state.error,
      prepare,
      connect,
      signIn,
      switchNetwork,
      disconnect,
    }),
    [state, prepare, connect, signIn, switchNetwork, disconnect],
  );

  return <WalletAuthContext.Provider value={value}>{children}</WalletAuthContext.Provider>;
}
