import { ArrowRight, Eye, Loader2, Lock } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import Button from "../components/Button";
import PageEnter from "../components/PageEnter";
import { startViewOnly } from "../lib/overview";
import { addressPattern } from "../lib/referrer";
import usePageTitle from "../lib/usePageTitle";
import { adminApi, overviewSupported } from "../services/api";

/**
 * Account overview lookup. Enter any member's wallet address to open their dashboard read-only — no
 * wallet connection or signature. Staking, restaking, claims and withdrawals stay locked.
 */
export default function Overview() {
  usePageTitle("Account overview");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [wallet, setWallet] = useState(() => searchParams.get("wallet") ?? searchParams.get("username") ?? "");
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);

  const view = async (event) => {
    event.preventDefault();
    const address = wallet.trim();
    if (!address) return setError("Wallet address is required.");
    if (!addressPattern.test(address)) return setError("Enter a valid wallet address (0x followed by 40 hex characters).");

    setChecking(true);
    setError(null);
    try {
      if (!(await adminApi.memberExists(address))) {
        setError("No account found for this wallet address. It has not joined the staking contract yet.");
        return;
      }
      startViewOnly(address);
      navigate("/dashboard", { replace: true });
    } catch (failure) {
      setError(failure?.message ?? "We couldn't read the staking contract just now. Try again.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <PageEnter>
      <div className="container-page grid items-center gap-12 pt-32 pb-24 lg:grid-cols-2">
        <div>
          <p className="eyebrow">Account</p>
          <h1 className="heading-hud mt-6 text-4xl leading-[0.95] sm:text-6xl">Overview.</h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-mist sm:text-lg">
            Look up any account by wallet address and see its dashboard exactly as the member does — stake, rewards, team, ranks and history.
          </p>
          <ul className="mt-8 max-w-md space-y-3 text-sm text-mist">
            {["Read-only: no wallet connection or signature needed", "Stake, restake, claims and withdrawals stay locked", "Exit any time from the dashboard"].map((item) => (
              <li key={item} className="flex items-start gap-3">
                <Lock size={14} className="mt-0.5 shrink-0 text-cyan" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <form className="glass p-6 sm:p-8" noValidate onSubmit={view}>
          <h2 className="text-xl font-semibold text-snow">View overview</h2>
          <p className="mt-1 text-sm text-mist">Enter a wallet address to open that account in read-only mode.</p>

          <label htmlFor="overview-wallet" className="mt-6 block text-sm font-medium text-snow">
            Wallet address
          </label>
          <input
            id="overview-wallet"
            value={wallet}
            onChange={(event) => {
              setWallet(event.target.value);
              if (error) setError(null);
            }}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={Boolean(error)}
            aria-describedby="overview-wallet-help"
            className="field num mt-2"
            placeholder="0x…"
            disabled={checking || !overviewSupported}
          />
          <p id="overview-wallet-help" role={error ? "alert" : undefined} className={`mt-2 text-sm ${error ? "text-[#f3b4b4]" : "text-mist"}`}>
            {error ?? (overviewSupported ? "Read straight from the staking contract." : "Overview needs the on-chain data source (VITE_STAKING_ADDRESS).")}
          </p>

          <Button type="submit" className="mt-6 w-full" disabled={checking || !overviewSupported}>
            {checking ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            {checking ? "Checking…" : "View overview"}
            {checking ? null : <ArrowRight size={16} aria-hidden="true" />}
          </Button>

          <p className="mt-6 text-center text-sm text-mist">
            Want full access instead?{" "}
            <Link to="/sign-in" className="font-semibold text-cyan hover:underline">
              Sign in with your wallet
            </Link>
          </p>
        </form>
      </div>
    </PageEnter>
  );
}
