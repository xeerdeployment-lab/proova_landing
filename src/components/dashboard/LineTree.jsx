import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import cx from "../../lib/cx";
import { shortAddress } from "../../lib/format";
import Tabs from "../ui/Tabs";

const views = [
  { id: "both", label: "Both" },
  { id: "up", label: "Upline" },
  { id: "down", label: "Downline" },
];

function Node({ member, side, query }) {
  const match = query && (member.address.toLowerCase().includes(query) || member.name.toLowerCase().includes(query) || String(member.position) === query);
  const tone = side === "up" ? "teal" : "accent";
  return (
    <li className="relative flex items-center gap-3 pl-8">
      <span className={cx("absolute left-[11px] top-1/2 h-px w-4", side === "up" ? "bg-teal/40" : "bg-accent/40")} aria-hidden="true" />
      <span
        className={cx(
          "absolute left-[7px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full border",
          member.active ? (tone === "teal" ? "border-teal bg-teal" : "border-accent bg-accent") : "border-white/25 bg-transparent",
        )}
        aria-hidden="true"
      />
      <div
        className={cx(
          "flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm transition",
          match ? "border-mint/60 bg-mint/10" : "border-white/8 bg-white/[0.02]",
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className={cx("num w-10 shrink-0 text-xs font-semibold", side === "up" ? "text-teal" : "text-accent")}>
            {side === "up" ? "U" : "D"}
            {member.distance}
          </span>
          <a
            href={member.url ?? undefined}
            target="_blank"
            rel="noreferrer"
            className="min-w-0 truncate text-snow hover:text-mint"
            title={member.address}
          >
            {member.name === shortAddress(member.address) ? member.address : `${member.name} · ${shortAddress(member.address)}`}
          </a>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs">
          <span className="num hidden text-mist sm:inline">#{member.position}</span>
          {member.earning ? <span className="rounded-full bg-mint/15 px-2 py-0.5 font-semibold text-mint">Paid slot</span> : null}
          <span className={member.active ? "text-snow" : "text-mist"}>{member.active ? "Active" : "Inactive"}</span>
        </div>
      </div>
    </li>
  );
}

/**
 * The global join-order line around the member: up to 40 wallets that joined before (upline) and 40 that
 * joined after (downline), nearest first. "Paid slot" marks the active neighbours inside the member's tier
 * cap — the ones the contract pays 0.45% of the member's stake when it stakes.
 */
export default function LineTree({ line }) {
  const [view, setView] = useState("both");
  const [query, setQuery] = useState("");
  const scroller = useRef(null);
  const you = useRef(null);
  const q = query.trim().toLowerCase();

  // Farthest upline at the top so the line reads in join order, top to bottom.
  const up = useMemo(() => [...line.up].reverse(), [line.up]);

  useEffect(() => {
    if (view !== "both" || !scroller.current || !you.current) return;
    scroller.current.scrollTop = you.current.offsetTop - scroller.current.clientHeight / 2 + you.current.clientHeight / 2;
  }, [view, line.position]);

  const summary = (members, total) => `${members.filter((m) => m.active).length} active of ${members.length}${total > members.length ? ` (line has ${total})` : ""}`;

  return (
    <div className="dash-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Line view" value={view} onChange={setView} tabs={views} />
        <label className="relative block w-full sm:w-64">
          <span className="sr-only">Search the line</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-mist" aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search address or #position"
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] py-2 pl-9 pr-3 text-sm text-snow placeholder:text-mist focus:border-mint/50 focus:outline-none"
          />
        </label>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {[
          ["Your position", `#${line.position}`],
          ["Upline", summary(line.up, line.upCount)],
          ["Downline", summary(line.down, line.downCount)],
          ["Paid slots", line.active && line.tier ? `${line.up.filter((m) => m.earning).length}/${line.tier.upline} up · ${line.down.filter((m) => m.earning).length}/${line.tier.downline} down` : "Stake to earn"],
        ].map(([label, value]) => (
          <div key={label} className="dash-card-flat px-3 py-2.5">
            <dt className="text-xs text-mist">{label}</dt>
            <dd className="num mt-0.5 font-semibold text-snow">{value}</dd>
          </div>
        ))}
      </dl>

      <div ref={scroller} className="relative mt-4 max-h-[36rem] overflow-y-auto pr-1">
        <span className="absolute bottom-2 left-[11px] top-2 w-px bg-gradient-to-b from-teal/40 via-mint/50 to-accent/40" aria-hidden="true" />

        {view !== "down" ? (
          <section aria-label="Upline">
            <p className="kicker mb-2 pl-8 text-teal">↑ Upline · joined before you</p>
            {up.length ? (
              <ol className="space-y-1.5">
                {up.map((member) => (
                  <Node key={member.address} member={member} side="up" query={q} />
                ))}
              </ol>
            ) : (
              <p className="pl-8 text-sm text-mist">Nobody joined before you.</p>
            )}
          </section>
        ) : null}

        <div ref={you} className="relative my-3 flex items-center gap-3 pl-8">
          <span className="absolute left-[3px] top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full border-2 border-mint bg-mint/30 shadow-[0_0_18px_rgba(131,247,181,0.5)]" aria-hidden="true" />
          <div className="flex flex-1 items-center justify-between rounded-xl border border-mint/50 bg-mint/10 px-3 py-2.5 text-sm">
            <span className="font-semibold text-snow">You</span>
            <span className="num text-xs text-mint">#{line.position}{line.tier ? ` · ${line.tier.name}` : ""}</span>
          </div>
        </div>

        {view !== "up" ? (
          <section aria-label="Downline">
            {line.down.length ? (
              <ol className="space-y-1.5">
                {line.down.map((member) => (
                  <Node key={member.address} member={member} side="down" query={q} />
                ))}
              </ol>
            ) : (
              <p className="pl-8 text-sm text-mist">Nobody has joined after you yet.</p>
            )}
            <p className="kicker mt-2 pl-8 text-accent">↓ Downline · joined after you</p>
          </section>
        ) : null}
      </div>
    </div>
  );
}
