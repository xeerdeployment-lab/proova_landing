import { useCallback, useEffect, useRef, useState } from "react";
import { newIdempotencyKey } from "../services/api";
import { ApiError } from "../services/errors";
import { useDashboard } from "./useDashboard";

export const overviewReadOnlyNote = "Overview mode is read-only. Staking, restaking, claims and withdrawals are turned off while you view another member.";

/** True while an admin is viewing another member's account; every money-moving action is off. */
export function useReadOnly() {
  return useDashboard().readOnly;
}

/** The loaded member account. Pages render inside the shell's gate, so it is always present. */
export function useAccount() {
  return useDashboard().account;
}

/** Server-aligned clock for countdowns. The server still decides; this only drives the display. */
export function useServerNow(tickMs = 1_000) {
  const { serverNow } = useDashboard();
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNow()), tickMs);
    return () => window.clearInterval(id);
  }, [serverNow, tickMs]);
  return now;
}

/**
 * Runs a money-moving request. One idempotency key is held for an attempt — including retries after
 * a network failure or an unconfirmed transaction — so a double click or a resend can never create a
 * second record (on-chain, a retry waits for the transaction already sent).
 */
export function useMutation(request) {
  const { applyAccount, readOnly } = useDashboard();
  const [state, setState] = useState({ status: "idle", result: null, error: null });
  const key = useRef(null);
  const busy = useRef(false);

  const submit = useCallback(
    async (args = {}) => {
      if (busy.current) return null;
      // The admin overview shows another member's account; a transaction would be signed by the admin's own wallet.
      if (readOnly) {
        setState({ status: "error", result: null, error: new ApiError("read_only", overviewReadOnlyNote, 403) });
        return null;
      }
      busy.current = true;
      key.current ??= newIdempotencyKey();
      setState({ status: "submitting", result: null, error: null });
      try {
        const result = await request({ ...args, idempotencyKey: key.current });
        applyAccount(result.account);
        setState({ status: "success", result, error: null });
        key.current = null;
        return result;
      } catch (error) {
        if (error.code !== "network" && error.code !== "tx_unconfirmed") key.current = null;
        setState({ status: "error", result: null, error });
        return null;
      } finally {
        busy.current = false;
      }
    },
    [applyAccount, readOnly, request],
  );

  const reset = useCallback(() => {
    key.current = null;
    setState({ status: "idle", result: null, error: null });
  }, []);

  return { ...state, submit, reset, submitting: state.status === "submitting" };
}
