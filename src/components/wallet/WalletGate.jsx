import { Check, Loader2, LogOut, PenLine, QrCode, ShieldCheck, Wallet } from "lucide-react";
import { useEffect } from "react";
import { useWalletAuth } from "../../hooks/useWalletAuth";
import cx from "../../lib/cx";
import { shortAddress } from "../../lib/format";
import { InlineError } from "../ui/States";

const failureCopy = {
  rejected: "The request was declined in your wallet. Nothing was shared or sent — try again when you're ready.",
  invalid: "That signature couldn't be verified for this wallet, so you weren't signed in. Sign a new message.",
  expired: "Your sign-in expired. Sign a new message to continue.",
  "account-changed": "Your wallet switched to a different account, so the previous sign-in ended. Sign in with this account to continue.",
};

const busy = new Set(["idle", "restoring", "connecting", "awaiting-signature", "verifying"]);

function Steps({ status, hasWallet }) {
  const signedIn = status === "authenticated";
  const steps = [
    { label: "Connect wallet", done: hasWallet, active: !hasWallet },
    { label: "Sign in message", done: signedIn, active: hasWallet && !signedIn },
    { label: "Open dashboard", done: false, active: signedIn },
  ];
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs" aria-label="Sign-in steps">
      {steps.map((step, index) => (
        <li
          key={step.label}
          className={cx(
            "flex items-center gap-1.5 rounded-full border px-2.5 py-1",
            step.done ? "border-accent/30 bg-accent/10 text-mint" : step.active ? "border-warning/30 bg-warning/[0.06] text-snow" : "border-line text-mist",
          )}
        >
          {step.done ? <Check size={12} aria-hidden="true" /> : <span className="num">{index + 1}</span>}
          {step.label}
        </li>
      ))}
    </ol>
  );
}

/** The exact EIP-4361 text the wallet is asked to sign. */
export function SignInMessage({ message }) {
  if (!message) return null;
  return (
    <details className="rounded-2xl border border-line bg-white/[0.02] p-3 text-xs" open>
      <summary className="cursor-pointer font-medium text-snow">Message you are signing</summary>
      <pre className="num mt-2 max-h-56 overflow-auto leading-relaxed whitespace-pre-wrap text-mist">{message}</pre>
    </details>
  );
}

function Waiting({ children }) {
  return (
    <p className="flex items-center gap-2 rounded-xl border border-warning/25 bg-warning/[0.06] px-3 py-2.5 text-sm text-warning" role="status">
      <Loader2 size={15} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      {children}
    </p>
  );
}

/**
 * Connect wallet → sign in. Used as the dashboard's route guard and on the sign-in page. It is a UI
 * gate only; the contract authorises every transaction on its own.
 */
export default function WalletGate({ className = "", title = "Sign in with your wallet" }) {
  const auth = useWalletAuth();
  const { status, address, connectors, message, error, networkName } = auth;
  const { prepare } = auth;

  useEffect(() => {
    prepare();
  }, [prepare]);

  const hasWallet = Boolean(address) && status !== "disconnected";
  const failure = failureCopy[status];

  return (
    <section className={cx("dash-card flex flex-col gap-5 p-6 sm:p-8", className)} aria-labelledby="wallet-gate-title">
      <div className="flex items-start gap-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent/10 text-mint">
          <Wallet size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 id="wallet-gate-title" className="text-lg font-semibold">
            {title}
          </h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-mist">
            Connect the wallet you stake with, then sign a short message to prove it&apos;s yours. Your stake, rewards and capability are read straight from the
            Proova contract on {networkName}.
          </p>
        </div>
      </div>

      <Steps status={status} hasWallet={hasWallet} />

      {status === "idle" || status === "restoring" ? <Waiting>Checking for a connected wallet…</Waiting> : null}

      {!hasWallet && !busy.has(status) ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {connectors.map((item) => (
            <div key={item.id}>
              <button type="button" className="btn btn-secondary w-full justify-start" disabled={!item.available} onClick={() => auth.connect(item.id)}>
                {item.id === "walletconnect" ? <QrCode size={16} aria-hidden="true" /> : <Wallet size={16} aria-hidden="true" />}
                {item.name}
              </button>
              {!item.available ? <p className="mt-1.5 text-xs text-mist">{item.hint}</p> : null}
            </div>
          ))}
        </div>
      ) : null}

      {status === "connecting" ? <Waiting>Approve the connection in your wallet, or scan the QR code with your mobile wallet.</Waiting> : null}

      {hasWallet ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white/[0.02] px-4 py-3 text-sm">
          <span className="flex items-center gap-2">
            <span className="live-dot" data-tone={auth.onTargetChain ? undefined : "warning"} aria-hidden="true" />
            <span className="num text-snow">{shortAddress(address)}</span>
            <span className="text-mist">· {auth.onTargetChain ? networkName : "wrong network"}</span>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={auth.disconnect} disabled={status === "awaiting-signature" || status === "verifying"}>
            <LogOut size={14} aria-hidden="true" />
            Use another wallet
          </button>
        </div>
      ) : null}

      {status === "wrong-network" ? (
        <div className="space-y-3">
          <p className="text-sm text-warning">Your wallet is on another network. Switch to {networkName} to sign in.</p>
          <button type="button" className="btn btn-primary" onClick={auth.switchNetwork}>
            Switch to {networkName}
          </button>
        </div>
      ) : null}

      {status === "awaiting-signature" ? (
        <>
          <Waiting>Confirm the signature request in your wallet. It costs no gas and approves nothing.</Waiting>
          <SignInMessage message={message} />
        </>
      ) : null}
      {status === "verifying" ? <Waiting>Verifying your signature…</Waiting> : null}

      {hasWallet && auth.onTargetChain && ["connected", "rejected", "invalid", "expired", "account-changed", "error"].includes(status) ? (
        <div className="space-y-3">
          {failure ? <p className="text-sm text-warning">{failure}</p> : null}
          <button type="button" className="btn btn-primary" onClick={auth.signIn}>
            <PenLine size={16} aria-hidden="true" />
            Sign in message
          </button>
        </div>
      ) : null}

      {!hasWallet && status === "rejected" ? <p className="text-sm text-warning">{failureCopy.rejected}</p> : null}
      {status === "error" || (status === "disconnected" && error) ? <InlineError error={error} /> : null}

      <p className="flex items-start gap-2 text-xs leading-relaxed text-mist">
        <ShieldCheck size={14} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        Signing in only proves to this page that you control the wallet, and lasts until you close or reload the tab. We never ask for your seed phrase or private
        key. Staking, approvals, claims and withdrawals are separate transactions you confirm in your wallet, checked by the contract.
      </p>
    </section>
  );
}
