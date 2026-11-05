import { Copy, KeyRound, ShieldCheck, Wallet } from "lucide-react";
import { Link } from "react-router";
import ReferralTools from "../../components/forms/ReferralTools";
import { useAccount } from "../../hooks/useAccount";
import useCopy from "../../hooks/useCopy";
import { useDashboard } from "../../hooks/useDashboard";
import { formatDate } from "../../lib/dates";
import usePageTitle from "../../lib/usePageTitle";

export default function Profile() {
  usePageTitle("Profile & Settings");
  const account = useAccount();
  const { member } = account;
  const { source } = useDashboard();
  const copy = useCopy();

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="dash-card p-5 sm:p-6">
          <p className="kicker">Profile</p>
          <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em]">Account details</h2>
          <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-mist">Member ID</dt>
              <dd className="num mt-1">{member.id}</dd>
            </div>
            <div>
              <dt className="text-xs text-mist">Joined</dt>
              <dd className="mt-1">{formatDate(member.joinedAt, true)}</dd>
            </div>
            <div>
              <dt className="text-xs text-mist">First stake</dt>
              <dd className="mt-1">{member.firstStakeAt ? formatDate(member.firstStakeAt, true) : "Not yet"}</dd>
            </div>
            <div>
              <dt className="text-xs text-mist">Plan version</dt>
              <dd className="num mt-1">{account.planVersion}</dd>
            </div>
          </dl>
          <p className="mt-6 text-sm font-medium">Connected wallet</p>
          {member.walletAddress ? (
            <div className="field mt-2 flex items-center gap-2">
              <code className="num min-w-0 flex-1 text-sm break-all text-snow">{member.walletAddress}</code>
              <button type="button" className="icon-btn h-8 w-8 shrink-0" onClick={() => copy(member.walletAddress, "Wallet address copied.")} aria-label="Copy wallet address">
                <Copy size={14} />
              </button>
            </div>
          ) : (
            <p className="mt-2 text-sm text-mist">No wallet connected.</p>
          )}
        </section>

        <section className="dash-card p-5 sm:p-6" aria-labelledby="security-title">
          <p className="kicker">Security</p>
          <h2 id="security-title" className="mt-1 text-lg font-semibold tracking-[-0.02em]">
            Wallet & access
          </h2>
          <div className="mt-5 rounded-2xl border border-line bg-white/[0.02] p-4">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Wallet size={16} className="text-accent" aria-hidden="true" />
              Linked wallet {source === "demo" ? <span className="text-[0.65rem] font-semibold tracking-wider text-warning uppercase">Demo</span> : null}
            </p>
            {member.walletAddress ? (
              <div className="mt-2 flex items-center gap-2">
                <code className="num min-w-0 flex-1 text-sm break-all text-mist">{member.walletAddress}</code>
                <button type="button" className="icon-btn h-9 w-9 shrink-0" onClick={() => copy(member.walletAddress, "Wallet address copied.")} aria-label="Copy wallet address">
                  <Copy size={14} />
                </button>
              </div>
            ) : (
              <p className="mt-2 text-sm text-mist">No wallet is linked to this account.</p>
            )}
          </div>
          <ul className="mt-5 space-y-3 text-sm leading-relaxed text-mist">
            <li className="flex gap-3">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              Stakes and payouts only use the address linked to your account. One active stake is allowed per address.
            </li>
            <li className="flex gap-3">
              <KeyRound size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
              Axora will never ask for your seed phrase or private key — not in support chats, email or this dashboard.
            </li>
          </ul>
          <div className="mt-5 flex gap-4 text-sm">
            <Link to="/privacy" className="text-mint hover:underline">
              Privacy
            </Link>
            <Link to="/terms" className="text-mint hover:underline">
              Terms
            </Link>
          </div>
        </section>
      </section>

      <ReferralTools />
    </div>
  );
}
