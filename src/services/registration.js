import { getAddress, isAddressEqual, zeroAddress } from "viem";
import { stakingAbi } from "../contracts/proovaStaking";
import { addressPattern } from "../lib/referrer";
import { publicClient, stakingAddress } from "./chainConfig";

/**
 * Registration as the contract defines it: a wallet is registered by its first stake, which also
 * fixes its referrer forever. These reads let the sign-in and register pages check that before any
 * transaction. Without a configured contract they report `null` (unknown) instead of guessing.
 */
export const contractConfigured = Boolean(stakingAddress);

const read = (functionName, args) => publicClient.readContract({ address: stakingAddress, abi: stakingAbi, functionName, args });

/** `{ registered, referrer }` for a wallet, or null when no contract is configured. */
export async function registrationOf(address) {
  if (!stakingAddress) return null;
  const [position, referral] = await Promise.all([read("getUserStake", [getAddress(address)]), read("getReferralInfo", [getAddress(address)])]);
  return { registered: position.firstStakeAt > 0n, referrer: referral.referrer === zeroAddress ? null : referral.referrer };
}

/** Why `referrer` can't be used by `self`, or null when it can. The referrer is mandatory. */
export async function referrerProblem(referrer, self) {
  const value = String(referrer ?? "").trim();
  if (!value) return "Enter the wallet address of the member who invited you.";
  if (!addressPattern.test(value)) return "Enter a full wallet address: 0x followed by 40 characters.";
  if (self && isAddressEqual(value, self)) return "You can't use your own wallet as the referrer.";
  if (!stakingAddress) return null;
  const position = await read("getUserStake", [getAddress(value)]);
  return position.firstStakeAt > 0n ? null : "That wallet hasn't staked yet, so it can't be a referrer. Check the address with the member who invited you.";
}
