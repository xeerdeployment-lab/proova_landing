import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useWalletAuth } from "../hooks/useWalletAuth";
import { endViewOnly, readViewOnly, startViewOnly } from "../lib/overview";
import { adminApi, api, dataSource, overviewSupported } from "../services/api";
import { DashboardContext } from "./dashboard-context";

const sidebarKey = "axora.dash.sidebar";
const prefsKey = "axora.dash.prefs";
const readsKey = "axora.dash.reads";
const pendingPollMs = 2_500;
// On-chain balances change when other members act, so the dashboard re-reads the contract periodically.
const chainPollMs = 30_000;

function loadStatus(error) {
  if (error.code === "offline") return "offline";
  if (error.code === "wallet_disconnected" || error.code === "no_wallet") return "disconnected";
  return "error";
}

const defaultPrefs = {
  rewards: true,
  withdrawals: true,
  team: true,
  announcements: true,
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Preferences are a convenience; the dashboard works without storage.
  }
}

const sameAddress = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();

/** True while the server still has something to settle, so the dashboard keeps checking. */
function hasPendingWork(account) {
  if (!account) return false;
  return Boolean(account.stake.pending) || account.balances.pendingWithdrawalCents > 0 || account.referrals.directs.some((d) => d.status === "pending");
}

export function DashboardProvider({ children }) {
  const [collapsed, setCollapsed] = useState(() => readJson(sidebarKey, false) === true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [readIds, setReadIds] = useState(() => new Set(readJson(readsKey, [])));
  const [prefs, setPrefs] = useState(() => ({ ...defaultPrefs, ...readJson(prefsKey, {}) }));
  const [toasts, setToasts] = useState([]);
  const [stored, setLoad] = useState({ status: dataSource === "offline" ? "offline" : "loading", account: null, error: null });
  const skew = useRef(0);

  // On-chain, the dashboard is gated on a wallet sign-in. `signedInAs` is the only wallet whose data
  // may be shown: with nobody signed in the dashboard is locked, and a loaded account that belongs
  // to another wallet (after an account switch) is never displayed — the view shows loading until
  // the signed-in wallet's own account arrives.
  const auth = useWalletAuth();
  const gated = dataSource === "chain";
  const signedInAs = gated ? (auth.authenticated ? auth.session.address : null) : "any";

  // Read-only overview (opened from /overview): any member's account, with no wallet signature. It
  // takes precedence over a signed-in wallet and keeps every money-moving action off.
  const navigate = useNavigate();
  const [overviewAs, setOverviewAs] = useState(readViewOnly);
  const viewing = overviewSupported && overviewAs ? overviewAs : null;
  const target = viewing ?? signedInAs;

  // Admin wallets (contract owner or VITE_ADMIN_WALLETS) also get the member directory. `adminCheck`
  // is tied to the wallet it was made for, so switching wallets re-checks.
  const [adminCheck, setAdminCheck] = useState({ address: null, isAdmin: false });
  const isAdmin = gated && signedInAs != null && adminCheck.address === signedInAs && adminCheck.isAdmin;

  useEffect(() => {
    if (!overviewSupported || !signedInAs) return undefined;
    let live = true;
    const settle = (value) => live && setAdminCheck({ address: signedInAs, isAdmin: value });
    adminApi.isAdmin(signedInAs).then(settle, () => settle(false));
    return () => {
      live = false;
    };
  }, [signedInAs]);

  const allowed = useRef(target);
  const viewingRef = useRef(viewing);
  const foreign = Boolean(gated && stored.account && !sameAddress(stored.account.member.walletAddress, target));
  const load = useMemo(() => {
    if (gated && !target) return { status: "locked", account: null, error: null };
    if (foreign) return { status: "loading", account: null, error: null };
    return stored;
  }, [gated, target, foreign, stored]);

  const applyAccount = useCallback(
    (account) => {
      if (!account) return;
      if (gated && !sameAddress(account.member?.walletAddress, allowed.current)) return;
      skew.current = new Date(account.serverTime).getTime() - Date.now();
      setLoad({ status: "ready", account, error: null });
    },
    [gated],
  );

  const refresh = useCallback(() => {
    if (dataSource === "offline" || (gated && !allowed.current)) return Promise.resolve();
    const request = viewingRef.current ? adminApi.getAccountOf(viewingRef.current) : api.getAccount();
    return request.then(applyAccount, (error) => {
      // A failed background refresh keeps the last good account (of this wallet) on screen.
      setLoad((current) => {
        const ours = current.account && (!gated || sameAddress(current.account.member.walletAddress, allowed.current));
        return ours ? current : { status: loadStatus(error), account: null, error };
      });
    });
  }, [applyAccount, gated]);

  // Signing in, signing in as another wallet, or opening / leaving an overview loads that account.
  useEffect(() => {
    allowed.current = target;
    viewingRef.current = viewing;
    if (dataSource === "offline" || (gated && !target)) return;
    refresh();
  }, [gated, target, viewing, refresh]);

  const startOverview = useCallback((address) => {
    startViewOnly(address);
    setOverviewAs(address);
  }, []);

  // Back to the lookup page, like logging out of the overview session.
  const exitOverview = useCallback(() => {
    endViewOnly();
    setOverviewAs(null);
    navigate("/overview", { replace: true });
  }, [navigate]);

  const pending = hasPendingWork(load.account);
  const pollMs = pending ? pendingPollMs : dataSource === "chain" && load.status === "ready" ? chainPollMs : null;
  // Poll only while the tab is visible; a returning tab refreshes at once so it never shows a stale balance.
  useEffect(() => {
    if (!pollMs) return undefined;
    let id = 0;
    const start = () => {
      window.clearInterval(id);
      id = document.hidden ? 0 : window.setInterval(refresh, pollMs);
    };
    const onVisibility = () => {
      if (!document.hidden) refresh();
      start();
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pollMs, refresh]);

  const retry = useCallback(() => {
    setLoad({ status: "loading", account: null, error: null });
    refresh();
  }, [refresh]);

  const serverNow = useCallback(() => Date.now() + skew.current, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((current) => {
      writeJson(sidebarKey, !current);
      return !current;
    });
  }, []);

  const markRead = useCallback((id) => {
    setReadIds((current) => {
      const next = new Set(current).add(id);
      writeJson(readsKey, [...next]);
      return next;
    });
  }, []);

  const allNotifications = load.account?.notifications;
  const markAllRead = useCallback(() => {
    setReadIds((current) => {
      const next = new Set(current);
      (allNotifications ?? []).forEach((item) => next.add(item.id));
      writeJson(readsKey, [...next]);
      return next;
    });
  }, [allNotifications]);

  const updatePref = useCallback((key, value) => {
    setPrefs((current) => {
      const next = { ...current, [key]: value };
      writeJson(prefsKey, next);
      return next;
    });
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast) => {
      const id = crypto.randomUUID();
      setToasts((current) => [...current, { id, tone: "info", ...toast }]);
      window.setTimeout(() => dismissToast(id), 4800);
    },
    [dismissToast],
  );

  const notifications = useMemo(
    () => (allNotifications ?? []).map((item) => ({ ...item, read: readIds.has(item.id) })),
    [allNotifications, readIds],
  );

  const value = useMemo(
    () => ({
      source: dataSource,
      status: load.status,
      error: load.error,
      account: load.account,
      refresh,
      retry,
      applyAccount,
      serverNow,
      isAdmin,
      overviewAs: viewing,
      readOnly: Boolean(viewing),
      startOverview,
      exitOverview,
      collapsed,
      toggleCollapsed,
      mobileOpen,
      setMobileOpen,
      searchOpen,
      setSearchOpen,
      notifications,
      unreadCount: notifications.filter((item) => !item.read).length,
      markRead,
      markAllRead,
      prefs,
      updatePref,
      toasts,
      pushToast,
      dismissToast,
    }),
    [
      load,
      refresh,
      retry,
      applyAccount,
      serverNow,
      isAdmin,
      viewing,
      startOverview,
      exitOverview,
      collapsed,
      toggleCollapsed,
      mobileOpen,
      searchOpen,
      notifications,
      markRead,
      markAllRead,
      prefs,
      updatePref,
      toasts,
      pushToast,
      dismissToast,
    ],
  );

  return <DashboardContext.Provider value={value}>{children}</DashboardContext.Provider>;
}
