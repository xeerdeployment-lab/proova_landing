import { useCallback, useState } from "react";
import { useNavigate } from "react-router";
import { useWalletAuth } from "./useWalletAuth";

/** Ends the sign-in, disconnects the wallet, and returns to the sign-in page. */
export function useLogout() {
  const { disconnect } = useWalletAuth();
  const navigate = useNavigate();
  const [loggingOut, setLoggingOut] = useState(false);

  const logout = useCallback(async () => {
    setLoggingOut(true);
    try {
      await disconnect();
    } finally {
      setLoggingOut(false);
      navigate("/sign-in", { replace: true, state: { loggedOut: true } });
    }
  }, [disconnect, navigate]);

  return { logout, loggingOut };
}
