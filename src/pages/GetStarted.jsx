import { Link } from "react-router";
import PageEnter from "../components/PageEnter";
import WalletAuthCard from "../components/wallet/WalletAuthCard";
import usePageTitle from "../lib/usePageTitle";

export default function GetStarted() {
  usePageTitle("Register");

  return (
    <PageEnter>
      <div className="container-page grid items-center gap-12 pt-32 pb-24 lg:grid-cols-2">
        <div>
          <p className="eyebrow">Register</p>
          <h1 className="heading-hud mt-6 text-4xl leading-[0.95] sm:text-6xl">Join with your wallet.</h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-mist sm:text-lg">
            Registration needs the wallet address of the member who invited you. You&apos;ll connect your wallet, sign one message, then open your first stake —
            that stake is what records your registration and referrer on-chain.
          </p>
          <ol className="mt-8 max-w-md space-y-3 text-sm text-mist">
            {["Enter your referrer's wallet address", "Connect your wallet and sign (free, no transaction)", "Open your first stake: approve USDT, then confirm"].map(
              (step, index) => (
                <li key={step} className="flex items-start gap-3">
                  <span className="num flex h-6 w-6 shrink-0 items-center justify-center border border-cyan/30 text-xs text-cyan">{index + 1}</span>
                  {step}
                </li>
              ),
            )}
          </ol>
          <p className="mt-6 max-w-md text-sm text-mist">
            Staking involves risk and rewards are not guaranteed.{" "}
            <Link to="/#opportunity" className="text-snow underline-offset-4 hover:underline">
              Read the model first
            </Link>
          </p>
        </div>

        <WalletAuthCard mode="register" />
      </div>
    </PageEnter>
  );
}
