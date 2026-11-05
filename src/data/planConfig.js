/**
 * The axora compensation plan as configuration. All money is integer cents and all rates are basis
 * points (1% = 100 bps), so no financial figure ever passes through a binary float.
 *
 * This file and `lib/plan.js` are the single calculation source. They have no browser dependencies,
 * so a backend can import them unchanged and stay the authority for every settled figure.
 *
 * Every rate mirrors the deployed ProovaStaking contract (`ProovaMath`). The contract is the
 * authority; these values only drive previews. Change them only when the contract changes.
 */
export const planConfig = {
  version: "2026.10-contract",

  stake: {
    minCents: 3_000,
    maxCents: 120_000,
    incrementCents: 1_000,
    platformFeeBps: 1_000,
    allocationBps: 9_000,
    oneActivePerAddress: true,
    presetsCents: [3_000, 6_000, 12_000, 30_000, 60_000, 120_000],
  },

  directReward: {
    // 10% of the 90% net allocation = 9% of the gross stake (ProovaMath.directReward).
    rateBps: 900,
    basis: "gross",
    // Credited as a gross claimable balance; it is paid out through the withdrawal split.
    oncePerSourceStake: true,
  },

  upDown: {
    // Fixed amount per eligible recipient: 0.5% of net = 0.45% of gross (ProovaMath.upDownPerRecipient).
    perRecipientBps: 45,
    basis: "gross",
    // Recipients are neighbours on the global join-order line, not the referral tree. Each side
    // walks at most `maxScan` positions and pays only wallets with an active stake.
    maxScan: 40,
    tiers: [
      { id: "tier-1", name: "Tier 1", minCents: 3_000, maxCents: 5_900, upline: 20, downline: 20 },
      { id: "tier-2", name: "Tier 2", minCents: 6_000, maxCents: 11_900, upline: 30, downline: 30 },
      { id: "tier-3", name: "Tier 3", minCents: 12_000, maxCents: 120_000, upline: 40, downline: 40 },
    ],
    splitRule: "contract",
    confirmed: true,
  },

  dailyIncome: {
    claimIntervalHours: 24,
    requiresActiveStake: true,
    levels: [
      { level: 1, rateCents: 1 },
      { level: 2, rateCents: 2 },
      { level: 3, rateCents: 3 },
      { level: 4, rateCents: 4 },
      { level: 5, rateCents: 5 },
      { level: 6, rateCents: 5 },
      { level: 7, rateCents: 5 },
      { level: 8, rateCents: 5 },
      { level: 9, rateCents: 5 },
      { level: 10, rateCents: 5 },
    ],
  },

  ranks: [
    { id: "initiator", name: "Initiator", selfStakeCents: 3_000, directCount: 2, directStakeCents: 3_000, windowHours: 72, deductionBps: 400 },
    { id: "explorer", name: "Explorer", selfStakeCents: 6_000, directCount: 2, directStakeCents: 6_000, windowHours: 72, deductionBps: 300 },
    { id: "builder", name: "Builder", selfStakeCents: 12_000, directCount: 2, directStakeCents: 12_000, windowHours: 72, deductionBps: 300 },
  ],

  withdrawal: {
    minCents: 100,
    // ProovaMath.splitWithdrawal, all of the gross amount: 45% you, 45% up/down, 4/3/3% rank pools.
    // The rank pools (10% in total) are the deduction; there is no other fee and no community fund.
    deductionBps: 1_000,
    memberShareBps: 4_500,
    upDownShareBps: 4_500,
    deductionSplit: {
      communityFundBps: 0,
      rankPoolBps: { initiator: 400, explorer: 300, builder: 300 },
    },
    blockWhilePending: true,
    blockWhenCapabilityReached: true,
    confirmed: true,
    basisNote:
      "Set by the staking contract: of the gross amount, 45% is paid to you, 45% is shared equally across eligible upline and downline wallets, and 4%, 3% and 3% fund the Initiator, Explorer and Builder pools. Rounding dust is added to your payout. There is no further fee. The full gross amount counts against your reward capability.",
  },

  capability: {
    baseMultiple: 3,
    // Cap = total gross of the current stake cycle (stake + restakes) × multiplier.
    basis: "current-stake",
    enhanced: [
      { directs: 15, withinDays: 10, multiple: 5 },
      { directs: 10, withinDays: 10, multiple: 4 },
    ],
    // What the contract counts against the cap: gross withdrawals, daily claims and rank claims.
    countedCategories: ["withdrawal", "daily_income", "rank_reward"],
    // The contract allows restaking at any time while a stake is active; once the cap is consumed
    // the stake closes and a new stake (at least the last amount) is required.
    restakeRequiredAtCap: false,
  },
};

export const transactionCategories = [
  { id: "stake", label: "Stake" },
  { id: "restake", label: "Restake" },
  { id: "platform_fee", label: "Platform fee" },
  { id: "direct_reward", label: "Direct reward" },
  { id: "updown_reward", label: "Up/Down reward" },
  { id: "daily_income", label: "Daily income" },
  { id: "rank_reward", label: "Rank reward" },
  { id: "withdrawal", label: "Withdrawal" },
  { id: "community_fund", label: "Community fund" },
];

export const rewardCategories = transactionCategories.filter((item) =>
  ["direct_reward", "updown_reward", "daily_income", "rank_reward"].includes(item.id),
);

export const ledgerStatuses = [
  { id: "pending", label: "Pending" },
  { id: "completed", label: "Completed" },
  { id: "failed", label: "Failed" },
  { id: "rejected", label: "Rejected" },
];

export function categoryLabel(id) {
  return transactionCategories.find((item) => item.id === id)?.label ?? id;
}
