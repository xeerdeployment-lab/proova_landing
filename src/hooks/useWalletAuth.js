import { useContext } from "react";
import { WalletAuthContext } from "../context/wallet-auth-context";

export function useWalletAuth() {
  const context = useContext(WalletAuthContext);
  if (!context) throw new Error("useWalletAuth must be used inside WalletAuthProvider.");
  return context;
}
