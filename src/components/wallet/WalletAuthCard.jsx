import { Loader2, QrCode, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { useWalletAuth } from "../../hooks/useWalletAuth";
import { shortAddress } from "../../lib/format";
import { endViewOnly } from "../../lib/overview";
import { addressPattern, saveReferrer, storedReferrer } from "../../lib/referrer";
import Button from "../Button";
import { SignInMessage } from "./WalletGate";

const failureCopy = {
  rejected: "The request was declined in your wallet. Nothing was shared or sent.",
  invalid: "That signature couldn't be verified for this wallet. Try again.",
  expired: "The sign-in request expired. Try again.",
  "account-changed": "Your wallet switched accounts. Sign in with the account you want to use.",
  "wrong-network": null,
};

const loadRegistration = () => import("../../services/registration");

function Waiting({ children }) {
  return (
    <p className="mt-5 flex items-center gap-2 border border-cyan/20 bg-navy/60 px-4 py-3 text-sm text-snow" role="status">
      <Loader2 size={15} className="shrink-0 animate-spin text-cyan motion-reduce:animate-none" aria-hidden="true" />
      {children}
    </p>
  );
}

function Notice({ tone = "info", children }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={
        tone === "error"
          ? "mt-5 border border-[#f3b4b4]/30 bg-[#f3b4b4]/[0.06] px-4 py-3 text-sm leading-relaxed text-[#f3b4b4]"
          : "mt-5 border border-cyan/15 bg-navy/60 px-4 py-3 text-sm leading-relaxed text-snow"
      }
    >
      {children}
    </div>
  );
}

/**
 * Wallet login (`mode="login"`) and registration (`mode="register"`), styled for the public site.
 *
 * Login: connect → sign the sign-in message → dashboard.
 * Register: referrer wallet (required) → connect → sign → the referrer is checked on-chain and
 * saved for the first stake, which is what registers the wallet in the contract and fixes the
 * referrer permanently. Nothing here sends a transaction.
 */
export default function WalletAuthCard({ mode = "login" }) {
  const register = mode === "register";
  const auth = useWalletAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [referrer, setReferrer] = useState(() => {
    const fromLink = params.get("ref")?.trim() ?? "";
    return addressPattern.test(fromLink) ? fromLink : storedReferrer();
  });
  const [touched, setTouched] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [checking, setChecking] = useState(false);

  const { prepare } = auth;
  useEffect(() => {
    prepare();
  }, [prepare]);

  const trimmed = referrer.trim();
  const referrerFormat = !trimmed
    ? "Enter the wallet address of the member who invited you."
    : !addressPattern.test(trimmed)
      ? "Enter a full wallet address: 0x followed by 40 characters."
      : null;
  const showReferrerError = register && (touched || outcome?.field) && (outcome?.field ?? referrerFormat);

  /** Runs after a successful signature: decide where this wallet goes. */
  const finish = async (address) => {
    // Signing in with your own wallet ends any read-only overview session.
    endViewOnly();
    setChecking(true);
    setOutcome(null);
    try {
      const registration = await loadRegistration();
      const mine = await registration.registrationOf(address);
      if (!register) {
        if (mine && !mine.registered) setOutcome({ kind: "unregistered" });
        else navigate("/dashboard", { replace: true });
        return;
      }
      if (mine?.registered) {
        setOutcome({ kind: "already", referrer: mine.referrer });
        return;
      }
      const problem = await registration.referrerProblem(trimmed, address);
      if (problem) {
        setOutcome({ kind: "error", field: problem });
        return;
      }
      saveReferrer(trimmed);
      navigate("/dashboard/stake", { replace: true });
    } catch {
      setOutcome({ kind: "error", message: "We couldn't read the staking contract just now. Check your connection and try again." });
    } finally {
      setChecking(false);
    }
  };

  /** Register checks the referrer before the wallet opens, so a typo never costs a signature. */
  const precheck = async () => {
    if (!register) return true;
    setTouched(true);
    if (referrerFormat) return false;
    setChecking(true);
    try {
      const problem = await (await loadRegistration()).referrerProblem(trimmed, auth.address);
      if (problem) setOutcome({ kind: "error", field: problem });
      return !problem;
    } catch {
      setOutcome({ kind: "error", message: "We couldn't check the referrer on the contract. Try again." });
      return false;
    } finally {
      setChecking(false);
    }
  };

  const start = async (kind) => {
    setOutcome(null);
    if (!(await precheck())) return;
    const session = await auth.connect(kind);
    if (session) await finish(session.address);
  };

  const signAgain = async () => {
    setOutcome(null);
    if (!(await precheck())) return;
    const session = auth.authenticated ? auth.session : await auth.signIn();
    if (session) await finish(session.address);
  };

  const { status, address, connectors, networkName } = auth;
  const busy = checking || ["idle", "restoring", "connecting", "awaiting-signature", "verifying"].includes(status);
  const connected = Boolean(address) && status !== "disconnected";
  const action = register ? "Register" : "Sign in";

  return (
    <div className="glass p-6 sm:p-8">
      {location.state?.loggedOut && !connected ? (
        <p role="status" className="mb-5 border border-cyan/15 bg-navy/60 px-4 py-3 text-sm leading-relaxed text-snow">
          You&apos;re logged out and your wallet is disconnected from this site.
        </p>
      ) : null}
      {register ? (
        <div>
          <label htmlFor="referrer-wallet" className="text-sm font-medium text-snow">
            Referral wallet address <span className="text-cyan">*</span>
          </label>
          <input
            id="referrer-wallet"
            name="referrer"
            value={referrer}
            onChange={(event) => {
              setReferrer(event.target.value);
              if (outcome?.field) setOutcome(null);
            }}
            onBlur={() => setTouched(true)}
            required
            spellCheck={false}
            autoComplete="off"
            aria-invalid={Boolean(showReferrerError)}
            aria-describedby="referrer-wallet-help"
            className="field num mt-2"
            placeholder="0x…"
            disabled={busy}
          />
          <p id="referrer-wallet-help" role={showReferrerError ? "alert" : undefined} className={`mt-2 text-sm ${showReferrerError ? "text-[#f3b4b4]" : "text-mist"}`}>
            {showReferrerError || "Required. The wallet of the member who invited you — it must already have staked. It's fixed permanently with your first stake."}
          </p>
        </div>
      ) : null}

      <div className={register ? "mt-6" : ""}>
        <p className="text-sm font-medium text-snow">{connected ? "Wallet" : "Connect your wallet"}</p>

        {connected ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border border-cyan/15 bg-navy/60 px-4 py-3 text-sm">
            <span className="flex items-center gap-2">
              <Wallet size={15} className="text-cyan" aria-hidden="true" />
              <span className="num text-snow">{shortAddress(address)}</span>
              <span className="text-mist">· {auth.onTargetChain ? networkName : "wrong network"}</span>
            </span>
            <button type="button" className="text-sm text-mist underline-offset-4 hover:text-snow hover:underline" onClick={auth.disconnect} disabled={busy}>
              Use another wallet
            </button>
          </div>
        ) : (
          <div className="mt-2 grid gap-3">
            {connectors.map((item) => (
              <div key={item.id}>
                <Button variant="secondary" className="w-full" disabled={!item.available || busy} onClick={() => start(item.id)}>
                  {item.id === "walletconnect" ? <QrCode size={16} aria-hidden="true" /> : <Wallet size={16} aria-hidden="true" />}
                  {item.id === "walletconnect" ? "WalletConnect (QR code)" : item.name}
                </Button>
                {!item.available ? <p className="mt-1.5 text-xs text-mist">{item.hint}</p> : null}
              </div>
            ))}
            {connectors.length === 0 ? <Waiting>Checking for a wallet…</Waiting> : null}
          </div>
        )}
      </div>

      {status === "connecting" ? <Waiting>Approve the connection in your wallet, or scan the QR code with your phone.</Waiting> : null}
      {status === "awaiting-signature" ? (
        <>
          <Waiting>Confirm the signature in your wallet. It costs no gas and approves nothing.</Waiting>
          <div className="mt-3">
            <SignInMessage message={auth.message} />
          </div>
        </>
      ) : null}
      {status === "verifying" ? <Waiting>Verifying your signature…</Waiting> : null}
      {checking && !["connecting", "awaiting-signature", "verifying"].includes(status) ? <Waiting>Checking the staking contract…</Waiting> : null}

      {failureCopy[status] ? <Notice tone="error">{failureCopy[status]}</Notice> : null}
      {status === "error" && auth.error ? <Notice tone="error">{auth.error.message}</Notice> : null}
      {outcome?.message ? <Notice tone="error">{outcome.message}</Notice> : null}
      {outcome?.kind === "unregistered" ? (
        <Notice>
          This wallet isn&apos;t registered yet.{" "}
          <Link to="/get-started" className="font-semibold text-cyan underline-offset-4 hover:underline">
            Register with a referrer
          </Link>{" "}
          to continue.
        </Notice>
      ) : null}
      {outcome?.kind === "already" ? (
        <Notice>
          This wallet is already registered{outcome.referrer ? ` with referrer ${shortAddress(outcome.referrer)}` : ""}. The referrer can&apos;t be changed.{" "}
          <Link to="/dashboard" className="font-semibold text-cyan underline-offset-4 hover:underline">
            Open your dashboard
          </Link>
        </Notice>
      ) : null}

      {status === "wrong-network" ? (
        <Button className="mt-6 w-full" onClick={auth.switchNetwork} disabled={busy}>
          Switch to {networkName}
        </Button>
      ) : connected ? (
        <Button className="mt-6 w-full" onClick={signAgain} disabled={busy}>
          {busy ? "Waiting for wallet…" : auth.authenticated ? `Continue as ${shortAddress(address)}` : action}
        </Button>
      ) : null}

      <p className="mt-4 text-sm text-mist">
        {register ? (
          <>
            Already registered?{" "}
            <Link to="/sign-in" className="text-snow underline-offset-4 hover:underline">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New to Axora?{" "}
            <Link to="/get-started" className="text-snow underline-offset-4 hover:underline">
              Register
            </Link>
          </>
        )}
      </p>
      <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-mist">
        <ShieldCheck size={14} className="mt-0.5 shrink-0 text-cyan" aria-hidden="true" />
        {action} only asks your wallet for a signature — no gas, no approval. We never ask for your seed phrase or private key.
        {register ? " Your registration is recorded on-chain with your first stake." : ""}
      </p>
    </div>
  );
}
