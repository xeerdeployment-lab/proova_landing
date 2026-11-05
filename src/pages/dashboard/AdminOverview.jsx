import { Coins, Eye, LogOut, RefreshCcw, Search, ShieldAlert, UserCheck, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import DashHeading from "../../components/dashboard/DashHeading";
import MetricCard from "../../components/dashboard/MetricCard";
import DataTable from "../../components/tables/DataTable";
import Pagination from "../../components/tables/Pagination";
import { EmptyState, InlineError, Skeleton } from "../../components/ui/States";
import StatusBadge from "../../components/ui/StatusBadge";
import { useDashboard } from "../../hooks/useDashboard";
import { formatDate } from "../../lib/dates";
import { shortAddress } from "../../lib/format";
import { formatCents } from "../../lib/money";
import { addressPattern } from "../../lib/referrer";
import usePageTitle from "../../lib/usePageTitle";
import { adminApi, overviewSupported } from "../../services/api";

const pageSize = 12;

/**
 * Admin-only member directory. Opening a member switches the whole dashboard to their account in
 * read-only overview mode; staking, restaking, claims and withdrawals are off until it is closed.
 */
export default function AdminOverview() {
  usePageTitle("Member Overview");
  const { isAdmin, overviewAs, startOverview, exitOverview } = useDashboard();
  const navigate = useNavigate();
  const [directory, setDirectory] = useState({ status: "loading", members: [], partial: false, error: null });
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [lookup, setLookup] = useState("");
  const [lookupError, setLookupError] = useState(null);

  const fetchMembers = useCallback(
    () =>
      adminApi.members().then(
        ({ members, partial }) => setDirectory({ status: "ready", members, partial, error: null }),
        (error) => setDirectory({ status: "error", members: [], partial: false, error }),
      ),
    [],
  );

  const loadMembers = () => {
    setDirectory((current) => ({ ...current, status: "loading", error: null }));
    fetchMembers();
  };

  useEffect(() => {
    if (isAdmin) fetchMembers();
  }, [isAdmin, fetchMembers]);

  const open = (address) => {
    startOverview(address);
    navigate("/dashboard");
  };

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = needle
      ? directory.members.filter((member) => member.address.toLowerCase().includes(needle) || member.referrer?.toLowerCase().includes(needle))
      : directory.members;
    return [...list].sort((a, b) => b.position - a.position);
  }, [directory.members, query]);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pages);

  if (!overviewSupported || !isAdmin) {
    return (
      <section className="dash-card">
        <EmptyState
          icon={ShieldAlert}
          title="Admins only"
          body={
            overviewSupported
              ? "Member overview is available to the contract owner and configured admin wallets. Sign in with an admin wallet to open it."
              : "Member overview reads accounts straight from the staking contract, so it needs the on-chain data source."
          }
        />
      </section>
    );
  }

  const ready = directory.status === "ready";
  const active = directory.members.filter((member) => member.active);
  const totalActive = active.reduce((sum, member) => sum + member.activeCents, 0);

  return (
    <div className="space-y-6">
      <DashHeading
        kicker="Admin"
        title="Member overview"
        lede="Open any member's dashboard exactly as they see it. Overview mode is read-only: staking, restaking, claims and withdrawals stay off until you exit."
        action={
          overviewAs ? (
            <button type="button" className="btn btn-secondary" onClick={exitOverview}>
              <LogOut size={16} aria-hidden="true" />
              Exit overview ({shortAddress(overviewAs)})
            </button>
          ) : null
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <MetricCard icon={Users} label="Members" {...(ready ? { count: directory.members.length } : { text: "—" })} />
        <MetricCard icon={UserCheck} label="Active stakes" tone="teal" index={1} {...(ready ? { count: active.length } : { text: "—" })} />
        <MetricCard icon={Coins} label="Active stake volume" tone="mint" index={2} {...(ready ? { cents: totalActive } : { text: "—" })} />
      </div>

      <form
        className="dash-card flex flex-col gap-3 p-5 sm:flex-row sm:items-end sm:p-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const value = lookup.trim();
          if (!addressPattern.test(value)) {
            setLookupError("Enter a valid wallet address (0x followed by 40 hex characters).");
            return;
          }
          setLookupError(null);
          open(value);
        }}
      >
        <label className="block min-w-0 flex-1 text-sm">
          <span className="font-medium text-snow">Open a wallet</span>
          <input
            value={lookup}
            onChange={(event) => setLookup(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
            autoComplete="off"
            className="field num mt-1.5 py-2.5 text-sm"
            aria-invalid={Boolean(lookupError)}
          />
          <span className={`mt-1.5 block text-xs ${lookupError ? "text-danger" : "text-mist"}`}>
            {lookupError ?? "Any address works, including wallets that have not staked yet."}
          </span>
        </label>
        <button type="submit" className="btn btn-primary sm:mb-6">
          <Eye size={16} aria-hidden="true" />
          View dashboard
        </button>
      </form>

      <section className="dash-card overflow-hidden" aria-labelledby="members-title">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
          <div>
            <h2 id="members-title" className="text-lg font-semibold tracking-[-0.02em]">
              All members
            </h2>
            <p className="mt-1 text-sm text-mist">
              Every wallet on the contract&apos;s global line, newest first. Click a row to open that member&apos;s dashboard.
            </p>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <label className="relative min-w-0 flex-1 sm:w-72">
              <span className="sr-only">Search members</span>
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-mist" aria-hidden="true" />
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                placeholder="Search wallet or referrer"
                spellCheck={false}
                className="field num py-2 pl-9 text-sm"
              />
            </label>
            <button type="button" className="icon-btn h-10 w-10 shrink-0" onClick={loadMembers} disabled={directory.status === "loading"} aria-label="Reload members">
              <RefreshCcw size={15} />
            </button>
          </div>
        </div>

        {directory.status === "loading" ? (
          <div className="space-y-2 px-5 pb-6 sm:px-6">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="h-11 w-full" />
            ))}
          </div>
        ) : directory.status === "error" ? (
          <div className="px-5 pb-6 sm:px-6">
            <InlineError error={directory.error} />
          </div>
        ) : (
          <>
            <DataTable
              caption="All members"
              rows={rows.slice((safePage - 1) * pageSize, safePage * pageSize)}
              emptyIcon={Users}
              emptyTitle={query ? "No matching members" : "No members yet"}
              emptyBody={query ? "Try another wallet or referrer address." : "Wallets appear here after their first stake."}
              onRowClick={(row) => open(row.address)}
              rowLabel={(row) => `View dashboard of ${row.address}`}
              columns={[
                { key: "position", header: "#", cell: (row) => <span className="num text-mist">{row.position}</span> },
                {
                  key: "wallet",
                  header: "Wallet",
                  cell: (row) => (
                    <span className="num text-snow" title={row.address}>
                      {shortAddress(row.address)}
                      {overviewAs && row.address.toLowerCase() === overviewAs.toLowerCase() ? <span className="ml-2 text-xs text-electric">viewing</span> : null}
                    </span>
                  ),
                },
                { key: "referrer", header: "Referrer", cell: (row) => <span className="num text-mist">{row.referrer ? shortAddress(row.referrer) : "—"}</span> },
                { key: "first", header: "First stake", cell: (row) => (row.firstStakeAt ? formatDate(row.firstStakeAt) : "—") },
                { key: "active", header: "Active stake", align: "right", cell: (row) => <span className="num">{row.active ? formatCents(row.activeCents) : "—"}</span> },
                { key: "total", header: "Total staked", align: "right", cell: (row) => <span className="num">{formatCents(row.totalCents)}</span> },
                { key: "status", header: "Status", cell: (row) => <StatusBadge status={row.active ? "active" : "closed"} /> },
                {
                  key: "view",
                  header: <span className="sr-only">Open</span>,
                  align: "right",
                  cell: () => (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-mint">
                      <Eye size={14} aria-hidden="true" />
                      View
                    </span>
                  ),
                },
              ]}
            />
            <Pagination page={safePage} pages={pages} total={rows.length} onPage={setPage} label="members" />
          </>
        )}
      </section>
    </div>
  );
}
