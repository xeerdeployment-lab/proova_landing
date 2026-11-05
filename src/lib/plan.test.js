import { describe, expect, it } from "vitest";
import { planConfig } from "../data/planConfig";
import { dailyIncomeRows, directRewardCents, stakeBreakdown, upDownPerRecipientCents, upDownPoolCents, upDownTierFor, validateStakeCents, withdrawalBreakdown } from "./plan";
import { addressPattern, captureReferrer, storedReferrer } from "./referrer";
import { centsToUnits, unitsToCents } from "./units";

const usd = (dollars) => Math.round(dollars * 100);

/** ProovaMath, transcribed in bigint raw units, so the previews can be checked against the contract. */
const proovaMath = {
  platformFee: (g) => g / 10n,
  directReward: (g) => (g * 9n) / 100n,
  upDownPerRecipient: (g) => (g * 45n) / 10_000n,
  split(g) {
    const rawUser = (g * 45n) / 100n;
    const upDown = (g * 45n) / 100n;
    const initiator = (g * 4n) / 100n;
    const explorer = (g * 3n) / 100n;
    const builder = (g * 3n) / 100n;
    const residual = g - (rawUser + upDown + initiator + explorer + builder);
    return { user: rawUser + residual, upDown, initiator, explorer, builder, residual };
  },
};
const UNIT_18 = 10n ** 18n;

describe("stake validation", () => {
  it.each([20, 25, 31, 1_210])("rejects $%i", (dollars) => {
    expect(validateStakeCents(usd(dollars))).not.toHaveLength(0);
  });
  it.each([30, 40, 1_000, 1_200])("accepts $%i", (dollars) => {
    expect(validateStakeCents(usd(dollars))).toHaveLength(0);
  });
  it("enforces a restake floor", () => {
    expect(validateStakeCents(usd(50), { minCents: usd(60) })).not.toHaveLength(0);
    expect(validateStakeCents(usd(60), { minCents: usd(60) })).toHaveLength(0);
  });
  it("charges the 10% platform fee once", () => {
    for (const dollars of [30, 120, 1_200]) {
      const { feeCents, allocationCents } = stakeBreakdown(usd(dollars));
      expect(BigInt(feeCents) * UNIT_18 / 100n).toBe(proovaMath.platformFee(BigInt(dollars) * UNIT_18));
      expect(feeCents + allocationCents).toBe(usd(dollars));
    }
  });
});

describe("rewards match ProovaMath", () => {
  it.each([30, 59, 60, 119, 120, 1_200])("direct and up/down for $%i", (dollars) => {
    const gross = BigInt(dollars) * UNIT_18;
    expect(directRewardCents(usd(dollars))).toBe(unitsToCents(proovaMath.directReward(gross), UNIT_18));
    expect(upDownPerRecipientCents(usd(dollars))).toBe(unitsToCents(proovaMath.upDownPerRecipient(gross), UNIT_18));
  });

  it.each([
    [30, 20],
    [59, 20],
    [60, 30],
    [119, 30],
    [120, 40],
    [1_200, 40],
  ])("$%i stake has %i positions per side", (dollars, positions) => {
    const tier = upDownTierFor(usd(dollars));
    expect(tier.upline).toBe(positions);
    expect(tier.downline).toBe(positions);
  });

  it("caps the up/down payout at per-recipient × all positions", () => {
    // $1,200 → $5.40 each × 80 positions = $432 (36% of gross), never the plan's nominal 40%.
    expect(upDownPoolCents(usd(1_200))).toBe(usd(432));
  });
});

describe("daily income", () => {
  it("uses the ten fixed per-level rates", () => {
    const { rows, totalCents } = dailyIncomeRows(Array(10).fill(1));
    expect(rows.map((row) => row.rateCents)).toEqual([1, 2, 3, 4, 5, 5, 5, 5, 5, 5]);
    expect(totalCents).toBe(40);
  });
  it("is zero with no eligible users", () => {
    expect(dailyIncomeRows([]).totalCents).toBe(0);
  });
});

describe("withdrawal split", () => {
  it("reconciles a $100 withdrawal exactly as the contract does", () => {
    const split = withdrawalBreakdown(usd(100));
    expect(split).toMatchObject({ memberCents: 4_500, upDownCents: 4_500, rankCents: 1_000, communityCents: 0, platformCents: 0, residualCents: 0 });
    expect(split.rankPools.map((pool) => pool.cents)).toEqual([400, 300, 300]);
  });

  it.each([100, 101, 199, 333, 12_345, 99_999])("matches ProovaMath and sums to gross for %i cents", (cents) => {
    const split = withdrawalBreakdown(cents);
    const chain = proovaMath.split(BigInt(cents));
    expect(split.memberCents).toBe(Number(chain.user));
    expect(split.upDownCents).toBe(Number(chain.upDown));
    expect(split.rankPools.map((pool) => pool.cents)).toEqual([chain.initiator, chain.explorer, chain.builder].map(Number));
    expect(split.memberCents + split.upDownCents + split.rankCents + split.communityCents + split.platformCents).toBe(cents);
  });

  it("has no extra fee beyond the rank pools", () => {
    expect(planConfig.withdrawal.memberShareBps + planConfig.withdrawal.upDownShareBps + planConfig.withdrawal.deductionBps).toBe(10_000);
  });
});

describe("unit conversion", () => {
  it("round-trips whole cents for 18- and 6-decimal tokens", () => {
    for (const unit of [UNIT_18, 10n ** 6n]) {
      expect(unitsToCents(centsToUnits(12_345, unit), unit)).toBe(12_345);
    }
  });
  it("floors sub-cent dust", () => {
    expect(unitsToCents(proovaMath.upDownPerRecipient(30n * UNIT_18), UNIT_18)).toBe(13); // $0.135
  });
  it("rejects fractional or negative cents", () => {
    expect(() => centsToUnits(1.5, UNIT_18)).toThrow();
    expect(() => centsToUnits(-1, UNIT_18)).toThrow();
  });
});

describe("referral capture", () => {
  const address = "0x1111111111111111111111111111111111111111";
  it("stores a valid ?ref= address and ignores junk", () => {
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    captureReferrer("?ref=not-an-address");
    expect(storedReferrer()).toBe("");
    captureReferrer(`?ref=${address}`);
    expect(storedReferrer()).toBe(address);
    expect(addressPattern.test(address)).toBe(true);
  });
});
