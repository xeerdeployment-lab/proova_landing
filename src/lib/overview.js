/**
 * Read-only overview session. `/overview` stores a wallet address here and opens the dashboard on
 * that account without a wallet signature. Every value shown is public contract data; staking,
 * restaking, claims and withdrawals stay off for as long as the session lasts.
 */
const storageKey = "proova.viewOnlyWallet";

export function readViewOnly() {
  try {
    return localStorage.getItem(storageKey) || null;
  } catch {
    return null;
  }
}

export function startViewOnly(address) {
  try {
    localStorage.setItem(storageKey, address);
  } catch {
    // Without storage the overview still opens; it just ends on reload.
  }
}

export function endViewOnly() {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Nothing stored, nothing to clear.
  }
}
