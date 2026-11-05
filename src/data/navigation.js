import {
  ArrowDownToLine,
  Award,
  Bell,
  CalendarClock,
  Coins,
  HandHeart,
  LayoutDashboard,
  Network,
  Receipt,
  Settings,
  ShieldCheck,
  Sparkles,
  UserPlus,
} from "lucide-react";

export const dashboardNav = [
  { group: "Portfolio", to: "/dashboard", label: "Overview", short: "Home", end: true, icon: LayoutDashboard },
  { group: "Portfolio", to: "/dashboard/stake", label: "Stake", icon: Coins, restricted: true },
  { group: "Portfolio", to: "/dashboard/rewards", label: "My Rewards", short: "Rewards", icon: Sparkles },
  { group: "Portfolio", to: "/dashboard/daily-income", label: "Daily Income", icon: CalendarClock },
  { group: "Network", to: "/dashboard/referrals", label: "Direct Referrals", short: "Referrals", icon: UserPlus },
  { group: "Network", to: "/dashboard/team", label: "Team Network", short: "Team", icon: Network },
  { group: "Network", to: "/dashboard/ranks", label: "Rank Rewards", icon: Award },
  { group: "Funds", to: "/dashboard/withdrawals", label: "Withdrawal", icon: ArrowDownToLine, restricted: true },
  { group: "Funds", to: "/dashboard/transactions", label: "Transaction History", short: "Transactions", icon: Receipt },
  { group: "Funds", to: "/dashboard/community-fund", label: "Community Fund", icon: HandHeart },
  { group: "Account", to: "/dashboard/profile", label: "Profile & Settings", short: "Profile", icon: Settings },  { group: "Account", to: "/dashboard/notifications", label: "Notifications", icon: Bell, hidden: true },
];

export const dashboardGroups = ["Portfolio", "Network", "Funds", "Account"];

/**
 * Shown only to admin wallets, so it is kept out of `dashboardNav` (which the landing page also
 * lists as public modules).
 */
export const adminNav = { group: "Admin", to: "/dashboard/admin", label: "Member Overview", short: "Members", icon: ShieldCheck };

/** Primary destinations for the mobile bottom bar. */
export const mobileNav = ["/dashboard", "/dashboard/stake", "/dashboard/rewards", "/dashboard/team", "/dashboard/profile"];
// In read-only overview mode the stake tab gives way to history.
export const mobileNavReadOnly = ["/dashboard", "/dashboard/transactions", "/dashboard/rewards", "/dashboard/team", "/dashboard/profile"];

/** Pages that move money; hidden and locked in read-only overview mode. */
export const isRestricted = (pathname) => dashboardNav.some((item) => item.restricted && (pathname === item.to || pathname.startsWith(`${item.to}/`)));

export function matchNav(pathname) {
  if (pathname === adminNav.to || pathname.startsWith(`${adminNav.to}/`)) return adminNav;
  return (
    dashboardNav.find((item) => (item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))) ??
    dashboardNav[0]
  );
}
