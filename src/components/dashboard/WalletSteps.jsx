import { Check, ExternalLink, Loader2, Minus, X } from "lucide-react";
import cx from "../../lib/cx";

const stateCopy = {
  checking: "Checking your USDT balance and approval…",
  wallet: "Confirm in your wallet",
  pending: "Waiting for the network to confirm…",
  confirmed: "Confirmed",
  skipped: "Already approved — no transaction needed",
};

/**
 * Live progress of a multi-transaction wallet flow (approve → stake). `progress` maps step id to
 * `{ state, explorerUrl }` as reported by the contract layer; `failed` marks the step that errored.
 */
export default function WalletSteps({ steps, progress, failed = false }) {
  const activeIndex = steps.findIndex((step) => !["confirmed", "skipped"].includes(progress[step.id]?.state));
  return (
    <ol className="space-y-3" aria-label="Wallet steps">
      {steps.map((step, index) => {
        const entry = progress[step.id];
        const done = entry?.state === "confirmed" || entry?.state === "skipped";
        const current = index === activeIndex;
        const error = failed && current;
        const working = current && !error;
        return (
          <li key={step.id} className="flex items-start gap-3 text-sm">
            <span
              className={cx(
                "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border",
                done && "border-accent/40 bg-accent/15 text-accent",
                working && "border-warning/40 bg-warning/10 text-warning",
                error && "border-danger/40 bg-danger/10 text-danger",
                !done && !working && !error && "border-line text-mist",
              )}
            >
              {entry?.state === "skipped" ? (
                <Minus size={14} aria-hidden="true" />
              ) : done ? (
                <Check size={14} aria-hidden="true" />
              ) : error ? (
                <X size={14} aria-hidden="true" />
              ) : working ? (
                <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <span className="text-[0.7rem]">{index + 1}</span>
              )}
            </span>
            <span className="min-w-0">
              <span className={cx("block font-medium", done ? "text-snow" : working ? "text-warning" : error ? "text-danger" : "text-mist")}>{step.label}</span>
              <span className="block text-xs text-mist">
                {error ? "Stopped — see the message below." : entry ? stateCopy[entry.state] : working ? "Preparing…" : step.hint}
              </span>
              {entry?.explorerUrl ? (
                <a href={entry.explorerUrl} target="_blank" rel="noreferrer noopener" className="mt-0.5 inline-flex items-center gap-1 text-xs text-mint hover:underline">
                  View transaction
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
