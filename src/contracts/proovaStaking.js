import { parseAbi } from "viem";

/**
 * axoraStaking (UUPS proxy) — the subset of the ABI this DApp calls, matching the deployed ABI
 * (BSC Testnet proxy 0x8372e06bB28DEFF7c3C433b1FDbc67341055D3B2, implementation
 * 0x30d72099547F4f02D7376AbAC44b6665474808F2). This implementation has no `dailyAvailable()`,
 * `getRewardBreakdown()`, `fundDailyRewardPool()` or `quote*()` helpers. There is no separate daily pool:
 * `ProtocolAccounting.dailyAvailable` is always zero, and daily claims are paid from
 * `tokenBalance - (bucketSum - stakeSurplus)`. `getDailyRewardEstimate` returns the pending total
 * (per-day rate × finished unclaimed days), not the per-day rate. The breakdown is
 * assembled from `getClaimableRewards`, `getDailyRewardEstimate`, `getUserInfo` and `getRank`.
 * If the implementation is upgraded, re-check these signatures against its ABI.
 */
export const stakingAbi = parseAbi([
  "struct StakeInfo { bool active; uint256 activeGross; uint256 lastGross; uint256 totalQualifyingGross; uint256 platformFeesPaid; uint256 netAllocated; uint64 firstStakeAt; uint64 lastStakeAt; }",
  "struct ReferralInfo { address referrer; uint256 qualifyingDirects; uint256 directs30; uint256 directs60; uint256 directs120; uint256 globalPosition; uint256 globalDownlineCount; uint64 capabilityWindowEnd; bool capabilityFinalized; uint8 multiplier; uint64 rankWindowEnd; bool rankWindowOpen; }",
  "struct RankInfo { bool initiator; bool explorer; bool builder; uint8 highestRank; uint256 ownStakeInWindow; uint64 rankWindowEnd; bool rankWindowOpen; uint256 initiatorPending; uint256 explorerPending; uint256 builderPending; }",
  "struct UserInfo { address referrer; bool registered; bool hasActiveStake; bool capabilityFinalized; uint8 multiplier; uint8 rankMask; uint256 qualifyingDirects; uint64 firstStakeAt; uint64 capabilityWindowEnd; uint256 activeGross; uint256 totalQualifyingGross; uint256 lifetimeConsumed; uint256 remainingCapability; uint256 directClaimable; uint256 upDownClaimable; }",
  "struct ProtocolAccounting { uint256 tokenBalance; uint256 accountedBalance; uint256 unsolicitedBalance; uint256 bucketSum; uint256 treasuryFeesSent; uint256 totalGrossStaked; uint256 totalNetAllocated; uint256 stakeLiability; uint256 stakeSurplus; uint256 dailyFunded; uint256 dailyPaid; uint256 dailyReserved; uint256 dailyAvailable; uint256 rankInitiatorPool; uint256 rankExplorerPool; uint256 rankBuilderPool; uint256 rankInitiatorUndistributed; uint256 rankExplorerUndistributed; uint256 rankBuilderUndistributed; uint256 withdrawalUpDownSurplus; uint256 totalLifetimeConsumed; uint256 cumulativeDirectAccrued; uint256 cumulativeStakeUpDownAccrued; uint256 cumulativeWithdrawalUpDownAllocated; uint256 cumulativeGrossWithdrawn; }",

  "function usdt() view returns (address)",
  "function unit() view returns (uint256)",
  "function tokenDecimals() view returns (uint8)",
  "function paused() view returns (bool)",
  "function owner() view returns (address)",
  "function defaultUser() view returns (address)",
  "function getProtocolAccounting() view returns (ProtocolAccounting)",
  "function globalPosition(address) view returns (uint256)",
  "function getUserStake(address account) view returns (StakeInfo)",
  "function getUserInfo(address account) view returns (UserInfo)",
  "function getReferralInfo(address account) view returns (ReferralInfo)",
  "function getRank(address account) view returns (RankInfo)",
  "function getClaimableRewards(address account) view returns (uint256 directClaimable, uint256 upDownClaimable, uint256 totalClaimableGross)",
  "function getDailyRewardEstimate(address account) view returns (uint256)",
  "function getActiveReferralCount(address account, uint256 level) view returns (uint256)",
  "function nextDailyClaimAt(address account) view returns (uint64)",
  "function getUplineCount(address account) view returns (uint256)",
  "function getDownlineCount(address account) view returns (uint256)",
  "function getUplineRecipient(address account, uint256 index) view returns (address)",
  "function getDownlineRecipient(address account, uint256 index) view returns (address)",

  "function stake(uint256 amount, address referrer)",
  "function restake(uint256 amount)",
  "function withdraw(uint256 grossAmount)",
  "function claimDirectReward()",
  "function claimUpDownReward()",
  "function claimDailyReward()",
  "function claimRankReward(uint8 rank) returns (uint256)",

  "event Staked(address indexed user, address indexed referrer, uint256 grossAmount, uint256 platformFee, uint256 netAllocation, uint256 stakeNonce)",
  "event Restaked(address indexed user, uint256 previousGross, uint256 newGross, uint256 platformFee, uint256 netAllocation, uint256 stakeNonce)",
  "event StakeRenewed(address indexed user, uint256 grossAmount, uint256 platformFee, uint256 netAllocation, uint256 stakeNonce)",
  "event StakeCapabilityCompleted(address indexed user, uint256 consumed, uint256 cap)",
  "event ReferralRegistered(address indexed user, address indexed referrer)",
  "event DirectRewardAccrued(address indexed staker, address indexed recipient, uint256 amount, uint256 grossStake, uint256 stakeNonce)",
  "event UpDownRewardAccrued(address indexed staker, address indexed recipient, uint8 side, uint256 amount, uint256 grossStake, uint256 stakeNonce)",
  "event WithdrawalUpDownAllocated(address indexed withdrawer, address indexed recipient, uint8 side, uint256 amount)",
  "event WithdrawalProcessed(address indexed user, uint256 grossAmount, uint256 userAmount, uint256 upDownAmount, uint256 initiatorAmount, uint256 explorerAmount, uint256 builderAmount, uint256 residualAddedToUser)",
  "event DailyRewardClaimed(address indexed user, uint256 amount, uint256 timestamp)",
  "event RankQualified(address indexed user, uint8 rank)",
  "event RankRewardClaimed(address indexed user, uint8 indexed rank, uint256 amount)",
  "event RankRewardMerged(address indexed user, uint8 indexed fromRank, uint8 indexed toRank, uint256 amount)",
  "event CapabilityTierUpdated(address indexed user, uint8 multiplier, uint256 qualifyingDirects)",

  "error ZeroAddress()",
  "error InvalidAddress()",
  "error InvalidTokenDecimals(uint8 decimals)",
  "error InvalidStakeAmount(uint256 amount)",
  "error StakeNotMultiple(uint256 amount)",
  "error ActiveStakeExists()",
  "error ReferrerImmutable(address currentReferrer)",
  "error NoActiveStake()",
  "error SelfReferral()",
  "error ReferrerNotRegistered(address referrer)",
  "error RestakeBelowPrevious(uint256 amount, uint256 previousGross)",
  "error ZeroAmount()",
  "error InvalidWithdrawAmount(uint256 amount)",
  "error InsufficientClaimable(uint256 requested, uint256 available)",
  "error InsufficientCapability(uint256 requested, uint256 remaining)",
  "error InsufficientDailyPool(uint256 requested, uint256 available)",
  "error InsufficientBacking(uint256 requested, uint256 available)",
  "error DailyClaimTooSoon(uint64 nextEligibleAt)",
  "error NothingToClaim()",
  "error NotEligible()",
  "error InvalidRank(uint8 rank)",
  "error InexactTransfer(uint256 expected, uint256 actual)",
  "error ObligationExceedsNet(uint256 obligation, uint256 net)",
  "error AccountingMismatch(uint256 buckets, uint256 accounted)",
  "error Insolvency(uint256 tokenBalance, uint256 accounted)",
  "error EnforcedPause()",
  "error ExpectedPause()",
  "error ReentrancyGuardReentrantCall()",
  "error NativeTokenNotAccepted()",
  "error SafeERC20FailedOperation(address token)",
  "error OwnableUnauthorizedAccount(address account)",
  "error DownlineIndexOutOfBounds(uint256 index, uint256 count)",
  "error UplineIndexOutOfBounds(uint256 index, uint256 count)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
]);

/** Rank ids used by the contract. */
export const RANK_IDS = { initiator: 1, explorer: 2, builder: 3 };
