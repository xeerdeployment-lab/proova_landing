import { Award, Gift, Timer } from "lucide-react";
import { useState } from "react";
import BreakdownRows from "../../components/dashboard/BreakdownRows";
import Countdown from "../../components/dashboard/Countdown";
import DashHeading from "../../components/dashboard/DashHeading";
import RankCard from "../../components/dashboard/RankCard";
import Ledger from "../../components/tables/Ledger";
import ProgressBar from "../../components/ui/ProgressBar";
import Reveal from "../../components/ui/Reveal";
import RuleNote from "../../components/ui/RuleNote";
import { InlineError } from "../../components/ui/States";
import TxLink from "../../components/ui/TxLink";
import { planConfig, transactionCategories } from "../../data/planConfig";
import { overviewReadOnlyNote, useAccount, useMutation, useReadOnly, useServerNow } from "../../hooks/useAccount";
import { useDashboard } from "../../hooks/useDashboard";
import { formatDate } from "../../lib/dates";
import { formatBps, formatCents } from "../../lib/money";
import { HOUR_MS, sumCents, withdrawalBreakdown } from "../../lib/plan";
import usePageTitle from "../../lib/usePageTitle";
import { api } from "../../services/api";

const exampleCents = 10_000;

/**
 * Rank pools are claimed separately and paid in full, limited by remaining reward capability. Shown
 * only when the data source reports claimable rank amounts (the on-chain source does).
 */
function RankClaims({ ranks, capability }) {
  const { pushToast } = useDashboard();
  const mutation = useMutation(api.claimRankReward);
  const readOnly = useReadOnly();
  const [claiming, setClaiming] = useState(null);
  const held = ranks.list.filter((rank) => rank.achieved);
  if (ranks.claimable == null || held.length === 0) return null;

  const claim = async (rank) => {
    setClaiming(rank.id);
    const result = await mutation.submit({ rank: rank.contractId });
    setClaiming(null);
    if (result) pushToast({ title: `${rank.name} reward claimed`, body: `${formatCents(result.amountCents)} was paid to your wallet.`, tone: "success" });
  };

  return (
    <section className="dash-card p-5 sm:p-6" aria-labelledby="rank-claims-title">
      <p className="kicker">Claim</p>
      <h2 id="rank-claims-title" className="mt-1 text-lg font-semibold tracking-[-0.02em]">
        Your rank pool shares
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-mist">
        Paid in full to your wallet, up to your remaining reward capability ({formatCents(capability.remainingCents)}). Anything above it stays claimable.
      </p>
      <ul className="mt-4 divide-y divide-line">
        {held.map((rank) => {
          const payable = Math.min(rank.pendingCents, capability.remainingCents);
          return (
            <li key={rank.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium text-snow">{rank.name}</p>
                <p className="num text-xs text-mist">
                  {formatCents(rank.pendingCents)} pending{payable < rank.pendingCents ? ` · ${formatCents(payable)} payable now` : ""}
                </p>
              </div>
              <button type="button" className="btn btn-primary btn-sm" disabled={readOnly || !ranks.claimable || payable === 0 || mutation.submitting} onClick={() => claim(rank)}>
                <Gift size={14} aria-hidden="true" />
                {claiming === rank.id ? "Claiming…" : `Claim ${formatCents(payable)}`}
              </button>
            </li>
          );
        })}
      </ul>
      {readOnly ? <p className="mt-2 text-xs text-mist">{overviewReadOnlyNote}</p> : null}
      <InlineError error={mutation.error} />
      {mutation.result ? <TxLink url={mutation.result.explorerUrl} className="mt-3" /> : null}
    </section>
  );
}

/** Live countdown of the 72-hour qualification window, which opens with the first stake. Hidden once it closes. */
function RankWindowTimer({ ranks }) {
  const { refresh } = useDashboard();
  const now = useServerNow();
  const first = ranks.list[0];
  const deadline = first?.deadline ?? null;
  if (deadline == null || now >= deadline) return null;

  const windowMs = (first.windowHours ?? 72) * HOUR_MS;
  const remaining = deadline - now;
  const startedAt = deadline - windowMs;
  const urgent = remaining < 12 * HOUR_MS;

  return (
    <section className="dash-card p-5 sm:p-6" aria-labelledby="rank-window-title">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${urgent ? "border-warning/30 bg-warning/10 text-warning" : "border-accent/30 bg-accent/10 text-mint"}`}>
            <Timer size={18} aria-hidden="true" />
          </span>
          <div>
            <p className="kicker" id="rank-window-title">
              Rank window open
            </p>
            <p className="mt-0.5 text-sm text-mist">Qualify for a rank before the {first.windowHours ?? 72}-hour window closes.</p>
          </div>
        </div>
        <Countdown to={new Date(deadline).toISOString()} onElapsed={refresh} className={`font-display-num text-3xl font-semibold ${urgent ? "text-warning" : "text-mint"}`} />
      </div>
      <div className="mt-4">
        <ProgressBar value={1 - remaining / windowMs} tone={urgent ? "warning" : undefined} label="Rank window elapsed" showLabel={false} />
        <div className="mt-2 flex justify-between gap-3 text-xs text-mist">
          <span>Started {formatDate(new Date(startedAt).toISOString(), true)}</span>
          <span>Closes {formatDate(new Date(deadline).toISOString(), true)}</span>
        </div>
      </div>
    </section>
  );
}

export default function RankAchievements() {
  usePageTitle("Rank Rewards");
  const account = useAccount();
  const { ranks } = account;
  const current = ranks.list.find((rank) => rank.id === ranks.current);
  const next = ranks.list.find((rank) => rank.id === ranks.next);
  const example = withdrawalBreakdown(exampleCents);
  const earned = sumCents(ranks.history.filter((row) => row.status === "completed"));

  return (
    <div className="space-y-8">
      <section className="hero-surface flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
        <div className="flex items-center gap-5">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-accent/30 bg-gradient-to-br from-accent/25 to-teal/10 text-mint shadow-[0_0_40px_rgba(57,217,138,0.25)]">
            <Award size={28} aria-hidden="true" />
          </span>
          <div>
            <p className="kicker text-mint/80">Current rank</p>
            <h2 className="mt-1 text-3xl font-semibold tracking-[-0.03em]">{current?.name ?? "No rank yet"}</h2>
            <p className="mt-1 text-sm text-mist">
              {next
                ? `Next: ${next.name} — ${next.checks.filter((check) => !check.met || check.pending).length} requirement(s) remaining.`
                : current
                  ? "Rank windows are complete."
                  : account.member.firstStakeAt
                    ? "Rank windows have closed."
                    : "Your 72-hour rank window opens with your first stake."}
            </p>
          </div>
        </div>
        <div className="dash-card-flat px-5 py-4 sm:text-right">
          <p className="text-xs text-mist">Rank rewards earned</p>
          <p className="font-display-num mt-1 text-2xl font-semibold text-mint">{formatCents(earned)}</p>
        </div>
      </section>

      <RankWindowTimer ranks={ranks} />

      <section aria-label="Ranks" className="grid gap-5 md:grid-cols-3">
        {ranks.list.map((rank, index) => (
          <RankCard key={rank.id} rank={rank} current={rank.id === ranks.current} index={index} />
        ))}
      </section>

      <RankClaims ranks={ranks} capability={account.capability} />

      <Reveal>
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="dash-card p-5 sm:p-6" aria-labelledby="rank-allocation-title">
            <p className="kicker">Allocation</p>
            <h2 id="rank-allocation-title" className="mt-1 text-lg font-semibold tracking-[-0.02em]">
              Where rank rewards come from
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-mist">
              Every withdrawal sends {formatBps(planConfig.withdrawal.deductionBps)} of its gross amount to the three rank pools. That is the whole deduction — nothing
              else is taken. Each qualified holder has one equal share of a pool.
            </p>
            <p className="kicker mt-5 mb-3">Example · {formatCents(exampleCents)} withdrawal</p>
            <BreakdownRows
              rows={[
                { label: `Rank pools (${example.labels.deduction})`, cents: example.rankCents },
                ...example.rankPools.map((pool) => ({ label: `${pool.name} pool (${formatBps(pool.bps)})`, cents: pool.cents, indent: true, swatch: "#F6C76A" })),
                { label: `Up/down allocation (${example.labels.upDown})`, cents: example.upDownCents, tone: "muted" },
                { label: `Paid to the member (${example.labels.member})`, cents: example.memberCents, tone: "muted" },
              ]}
            />
          </section>
          <div className="space-y-4">
            <RuleNote title="How rank rewards are paid">
              Rank shares are claimed from this page and paid in full, not through the withdrawal split. Each claim counts against your reward capability; anything
              above your remaining capability stays pending for you. Pool amounts that arrive while a rank has no holders are kept in that pool.
            </RuleNote>
            <section className="dash-card p-5 text-sm sm:p-6">
              <p className="font-medium text-snow">How qualification works</p>
              <ul className="mt-2 space-y-1.5 leading-relaxed text-mist">
                <li>• Each rank needs your own stake and two direct referrals at the rank&apos;s minimum stake.</li>
                <li>• Everything must be completed within 72 hours of your first stake. Recorded timestamps decide.</li>
                <li>• A direct&apos;s restake inside your window can lift them into a higher threshold.</li>
                <li>• Your highest qualified rank is your current rank.</li>
              </ul>
            </section>
          </div>
        </div>
      </Reveal>

      <Reveal>
        <section>
          <DashHeading kicker="History" title="Rank reward history" />
          <Ledger
            rows={ranks.history}
            categories={transactionCategories.filter((item) => item.id === "rank_reward")}
            filename="axora-rank-rewards.csv"
            pageSize={6}
            emptyTitle="No rank rewards yet"
            emptyBody="Once you hold a rank, your share of each pool appears here as withdrawals are processed."
          />
        </section>
      </Reveal>
    </div>
  );
}
