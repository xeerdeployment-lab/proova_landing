import PageEnter from "../components/PageEnter";
import WalletAuthCard from "../components/wallet/WalletAuthCard";
import usePageTitle from "../lib/usePageTitle";

export default function SignIn() {
  usePageTitle("Sign in");

  return (
    <PageEnter>
      <div className="container-page grid items-center gap-12 pt-32 pb-24 lg:grid-cols-2">
        <div>
          <p className="eyebrow">Account</p>
          <h1 className="heading-hud mt-6 text-4xl leading-[0.95] sm:text-6xl">Sign in.</h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-mist sm:text-lg">
            Your wallet is your account. Connect it and sign one message to prove it&apos;s yours — no email, no password, nothing stored on a server.
          </p>
          <ol className="mt-8 max-w-md space-y-3 text-sm text-mist">
            {["Connect MetaMask, Trust Wallet or any WalletConnect wallet", "Sign the sign-in message (free, no transaction)", "Your dashboard opens with your stake and rewards"].map(
              (step, index) => (
                <li key={step} className="flex items-start gap-3">
                  <span className="num flex h-6 w-6 shrink-0 items-center justify-center border border-cyan/30 text-xs text-cyan">{index + 1}</span>
                  {step}
                </li>
              ),
            )}
          </ol>
        </div>

        <WalletAuthCard mode="login" />
      </div>
    </PageEnter>
  );
}
