import { ShieldCheck } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import { planConfig } from "../../data/planConfig";
import { overviewReadOnlyNote, useAccount, useMutation, useReadOnly } from "../../hooks/useAccount";
import { centsToInput, formatCents, parseMoneyInput } from "../../lib/money";
import { capabilitySummary, directRewardCents, stakeBreakdown, upDownPerRecipientCents, upDownPoolCents, upDownTierFor, validateStakeCents } from "../../lib/plan";
import { addressPattern } from "../../lib/referrer";
import { api } from "../../services/api";
import BreakdownRows from "../dashboard/BreakdownRows";
import SuccessMark from "../dashboard/SuccessMark";
import TxProgress from "../dashboard/TxProgress";
import WalletSteps from "../dashboard/WalletSteps";
import { CoinStack } from "../dashboard/Visuals";
import Modal from "../ui/Modal";
import { InlineError } from "../ui/States";
import TxLink from "../ui/TxLink";
import AmountField from "./AmountField";

/**
 * The cap this stake would give. On-chain a restake adds to the current cycle's base at the current
 * multiplier; a first or next-cycle stake starts a new base at 3x.
 */
function projectCapability(account, cents, restake) {
  if (account.source !== "chain") {
    return capabilitySummary({ stakeCents: cents, firstStakeAt: account.member.firstStakeAt, directs: account.referrals.directs, countedCents: 0, now: account.serverTime });
  }
  const adds = restake && Boolean(account.stake.active);
  const multiple = adds ? account.capability.multiple : planConfig.capability.baseMultiple;
  return { multiple, maxCents: ((adds ? account.capability.stakeCents : 0) + cents) * multiple, adds };
}

function referrerProblem(value, own) {
  if (!value) return "A referrer is required. Enter the wallet address of the member who invited you.";
  if (!addressPattern.test(value)) return "Enter a full wallet address (0x followed by 40 characters).";
  if (own && value.toLowerCase() === own.toLowerCase()) return "You can't use your own address as the referrer.";
  return null;
}

/**
 * New stake or restake. Validation here is a preview of the contract (or server) rules; the request
 * itself is re-validated there, including the one-active-stake rule.
 */
export default function StakeForm({ mode = "stake" }) {
  const account = useAccount();
  const onChain = account.source === "chain";
  const restake = mode === "restake";
  const renew = restake && account.stake.restake.mode === "renew";
  const rules = planConfig.stake;
  const minCents = restake ? account.stake.restake.minCents : rules.minCents;
  const maxCents = restake ? account.stake.restake.maxCents : rules.maxCents;
  const readOnly = useReadOnly();
  const allowed = !readOnly && (restake ? account.stake.restake.allowed : account.stake.canStake);
  const blockedReason = readOnly
    ? overviewReadOnlyNote
    : restake
    ? account.stake.restake.reason
    : account.stake.pending
      ? "A stake is awaiting confirmation."
      : account.stake.restake.required
        ? "Your previous stake's capability is used up. Open your next stake from the Stake page."
        : "This address already has an active stake. One active stake is allowed at a time.";

  const [raw, setRaw] = useState(() => centsToInput(restake ? minCents : 12_000));
  const [referrer, setReferrer] = useState(() => account.member.suggestedReferrer ?? "");
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  // On-chain progress per wallet step: { approve: { state, explorerUrl }, stake: { … } }.
  const [progress, setProgress] = useState({});
  const request = useCallback((args) => (restake ? api.restake(args) : api.stake(args)), [restake]);
  const mutation = useMutation(request);
  const walletSteps = [
    { id: "approve", label: "Approve USDT", hint: "Lets the staking contract take exactly this amount" },
    { id: "stake", label: `Confirm ${renew ? "new stake" : restake ? "restake" : "stake"}`, hint: "Sends the stake transaction" },
  ];
  const showSteps = onChain && (mutation.submitting || mutation.status === "error" || mutation.status === "success") && Object.keys(progress).length > 0;

  const confirm = () => {
    setSentVerb(verb);
    setProgress({});
    mutation.submit({
      amountCents: cents,
      referrer: askReferrer ? referrer.trim() : undefined,
      onProgress: ({ step, state, explorerUrl }) => setProgress((current) => ({ ...current, [step]: { state, explorerUrl } })),
    });
  };

  const askReferrer = onChain && !restake && account.stake.canStake;
  const referrerError = askReferrer ? referrerProblem(referrer.trim(), account.member.walletAddress) : null;
  const parsed = parseMoneyInput(raw);
  const errors = parsed.error ? [parsed.error] : validateStakeCents(parsed.cents, { minCents });
  const valid = errors.length === 0 && !referrerError;
  const cents = errors.length === 0 ? parsed.cents : null;
  const breakdown = cents ? stakeBreakdown(cents) : null;
  const tier = upDownTierFor(cents);
  const multiple = account.capability.multiple || planConfig.capability.baseMultiple;
  const projectedCap = cents ? projectCapability(account, cents, restake) : null;

  // The Stake page flips this form to restake once a first stake confirms; keep the result modal's wording.
  const [sentVerb, setSentVerb] = useState(null);
  const verb = (open && sentVerb) || (renew ? "New stake" : restake ? "Restake" : "Stake");
  const tx = mutation.result ? account.ledger.find((row) => row.relatedId === mutation.result.transactionId && (row.category === "stake" || row.category === "restake")) : null;
  const txStatus = mutation.submitting ? "submitting" : (tx?.status ?? mutation.result?.status);

  const openReview = (event) => {
    event.preventDefault();
    if (!valid || !allowed) return;
    mutation.reset();
    setSentVerb(null);
    setAgreed(false);
    setOpen(true);
  };

  const close = () => {
    if (mutation.submitting) return;
    setOpen(false);
  };

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      <form className="dash-card p-5 sm:p-7" onSubmit={openReview} noValidate>
        <p className="kicker">{renew ? "Next stake" : restake ? "Restake" : "New stake"}</p>
        <h2 className="mt-1 text-xl font-semibold tracking-[-0.02em] sm:text-2xl">
          {renew ? "Open your next stake" : restake ? "Choose your restake amount" : "Choose an amount to stake"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-mist">
          {formatCents(minCents)} to {formatCents(maxCents)} in {formatCents(rules.incrementCents)} steps. A {breakdown?.feeLabel ?? "10%"} platform fee applies
          {restake ? `; the amount must be at least your last stake.` : "."}
          {onChain ? " Your wallet approves the exact USDT amount, then confirms the stake." : ""}
        </p>

        {!allowed && blockedReason ? <p className="mt-4 rounded-xl border border-warning/25 bg-warning/[0.06] px-3 py-2.5 text-sm text-warning">{blockedReason}</p> : null}

        <div className="mt-6">
          <AmountField
            id={`${mode}-amount`}
            label={`${verb} amount`}
            raw={raw}
            onRaw={setRaw}
            cents={parsed.cents}
            error={raw && errors.length ? errors[0] : null}
            presets={rules.presetsCents.map((value) => ({ cents: value }))}
            presetLabel={(preset) => `$${preset.cents / 100}`}
            minCents={minCents}
            maxCents={maxCents}
            stepCents={rules.incrementCents}
            slider
          />
        </div>

        {askReferrer ? (
          <label className="mt-5 block text-sm">
            <span className="font-medium text-snow">
              Referrer wallet <span className="text-accent">*</span>
            </span>
            <input
              value={referrer}
              onChange={(event) => setReferrer(event.target.value)}
              placeholder="0x…"
              spellCheck={false}
              autoComplete="off"
              className="field num mt-1.5 py-2.5 text-sm"
              aria-invalid={Boolean(referrerError)}
            />
            <span className={`mt-1.5 block text-xs ${referrerError ? "text-danger" : "text-mist"}`}>
              {referrerError ?? "Required. The wallet that invited you. It must already have staked, and it is fixed permanently with your first stake."}
            </span>
          </label>
        ) : null}

        <button type="submit" className="btn btn-primary mt-6 w-full sm:w-auto" disabled={!valid || !allowed}>
          Review {verb.toLowerCase()}
        </button>
        {!allowed ? <p className="mt-3 text-xs text-mist">You can still use the calculator above; submitting is unavailable right now.</p> : null}
      </form>

      <aside className="dash-card relative overflow-hidden p-5 sm:p-6" aria-label={`${verb} preview`}>
        <CoinStack cents={cents} className="pointer-events-none absolute -top-6 -right-10 h-44 w-44 opacity-80" />
        <p className="kicker">Preview</p>
        <p className="font-display-num mt-2 text-3xl font-semibold text-snow">{cents ? formatCents(cents) : "—"}</p>
        <p className="mt-1 text-sm text-mist">{tier ? `${tier.name} · ${tier.upline} up / ${tier.downline} down positions` : "Enter a valid amount"}</p>

        {breakdown ? (
          <BreakdownRows
            className="mt-6"
            rows={[
              { label: `${verb} amount`, cents: breakdown.amountCents },
              { label: `Platform fee (${breakdown.feeLabel})`, cents: breakdown.feeCents, negative: true, tone: "muted" },
              {
                label: `Up/down: ${formatCents(upDownPerRecipientCents(cents))} per active neighbour`,
                cents: upDownPoolCents(cents),
                hint: `At most, if all ${tier ? tier.upline + tier.downline : 0} positions are active`,
                tone: "muted",
              },
              { label: `Direct reward to your referrer (${planConfig.directReward.rateBps / 100}%)`, cents: directRewardCents(cents), tone: "muted" },
            ]}
            total={{ label: `Net allocation (${breakdown.allocationLabel})`, cents: breakdown.allocationCents }}
          />
        ) : null}

        {projectedCap ? (
          <div className="mt-5 rounded-2xl border border-accent/20 bg-accent/[0.05] p-4 text-sm">
            <p className="flex items-center gap-2 font-medium text-snow">
              <ShieldCheck size={16} className="text-accent" aria-hidden="true" />
              Reward capability up to {formatCents(projectedCap.maxCents)}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-mist">
              {projectedCap.adds
                ? `${projectedCap.multiple}x your current stake total plus this restake.`
                : `${projectedCap.multiple}x this stake.`}{" "}
              Withdrawals, daily income and rank claims count toward the cap. When it is used up the stake closes, and a new stake of at least this amount is
              needed to keep earning.
            </p>
          </div>
        ) : null}
        {multiple > planConfig.capability.baseMultiple ? <p className="mt-3 text-xs text-mint">Your {multiple}x lifetime multiplier applies.</p> : null}
      </aside>

      <Modal
        open={open}
        title={mutation.status === "success" ? (txStatus === "completed" ? `${verb} confirmed` : `${verb} submitted`) : `Confirm ${verb.toLowerCase()}`}
        description={
          mutation.status === "success"
            ? undefined
            : onChain
              ? "Check every line. Your wallet will ask you to approve USDT if needed, then to confirm the transaction."
              : "Check every line before you confirm. The server validates the request again."
        }
        onClose={close}
      >
        {mutation.status === "success" ? (
          <div className="flex flex-col items-center text-center">
            <SuccessMark tone={txStatus === "completed" ? "success" : "pending"} />
            <p className="font-display-num mt-4 text-2xl font-semibold">{formatCents(mutation.result.amountCents)}</p>
            <p className="num mt-1 text-xs break-all text-mist">Reference {mutation.result.transactionId}</p>
            <TxLink url={mutation.result.explorerUrl} className="mt-2" />
            <div className="mt-6 w-full rounded-2xl border border-line p-4 text-left">
              {onChain ? (
                <WalletSteps steps={walletSteps} progress={progress} />
              ) : (
                <TxProgress status={txStatus} steps={["Request sent", "Awaiting wallet confirmation", "Stake active"]} />
              )}
            </div>
            <div className="mt-6 flex w-full flex-col gap-2 sm:flex-row">
              <Link to="/dashboard/transactions" className="btn btn-secondary flex-1" onClick={() => setOpen(false)}>
                View transactions
              </Link>
              <button type="button" className="btn btn-primary flex-1" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        ) : breakdown ? (
          <div className="space-y-5">
            <BreakdownRows
              rows={[
                { label: `${verb} amount`, cents: breakdown.amountCents },
                { label: `Platform fee (${breakdown.feeLabel})`, cents: breakdown.feeCents, negative: true },
              ]}
              total={{ label: "Net allocation", cents: breakdown.allocationCents }}
            />
            <ul className="space-y-1.5 text-xs leading-relaxed text-mist">
              <li>• {tier?.name}: up to {tier?.upline} upline and {tier?.downline} downline positions.</li>
              <li>
                • One active stake per address.{" "}
                {onChain && restake && !renew
                  ? "This restake becomes your current stake amount and adds to your reward cap."
                  : renew
                    ? "This opens a new reward cycle with your existing referrer and line position."
                    : restake
                      ? "Your current stake closes when this one confirms."
                      : ""}
              </li>
              {askReferrer ? (
                <li>
                  • Referrer: <span className="num break-all">{referrer.trim()}</span> (permanent).
                </li>
              ) : null}
              <li>• Rewards count toward a {projectedCap?.multiple}x cap of {formatCents(projectedCap?.maxCents)}. Rewards are not guaranteed.</li>
            </ul>
            <label className="flex items-start gap-3 text-sm text-snow">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#39D98A]" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />I understand the
              fee, the reward cap and that this cannot be reversed once confirmed.
            </label>
            {showSteps ? (
              <div className="rounded-2xl border border-line p-4">
                <WalletSteps steps={walletSteps} progress={progress} failed={mutation.status === "error"} />
              </div>
            ) : null}
            <InlineError error={mutation.error} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-secondary" onClick={close} disabled={mutation.submitting}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={!agreed || mutation.submitting} onClick={confirm}>
                {mutation.submitting ? (onChain ? "Waiting for wallet…" : "Submitting…") : mutation.status === "error" ? "Try again" : onChain ? `Approve & stake ${formatCents(cents)}` : `Confirm ${formatCents(cents)}`}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
