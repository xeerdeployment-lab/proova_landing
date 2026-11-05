/**
 * Referral capture. A `?ref=0x…` link (or the register page) stores the referrer locally so the
 * first stake can bind it.
 * The contract is the authority: it rejects unregistered referrers and fixes the referrer forever
 * on the first stake, so a stored value is only a pre-fill.
 */
const storageKey = "proova.referrer";
export const addressPattern = /^0x[0-9a-fA-F]{40}$/;

export function captureReferrer(search = typeof window === "undefined" ? "" : window.location.search) {
  const ref = new URLSearchParams(search).get("ref")?.trim();
  if (!ref || !addressPattern.test(ref)) return;
  try {
    localStorage.setItem(storageKey, ref);
  } catch {
    // Without storage the member can still paste the referrer address.
  }
}

export function saveReferrer(address) {
  if (!addressPattern.test(address ?? "")) return;
  try {
    localStorage.setItem(storageKey, address);
  } catch {
    // The stake form still accepts the address typed again.
  }
}

export function storedReferrer() {
  try {
    const value = localStorage.getItem(storageKey);
    return value && addressPattern.test(value) ? value : "";
  } catch {
    return "";
  }
}
