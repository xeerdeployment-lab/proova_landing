# axora

Premium marketing site for the arora community business platform.

```bash
npm install
npm run dev
```

The site introduces the brand, the opportunity, and the standards for participation. It does not publish products, compensation terms, or performance figures until those details are real and approved. Earnings are not guaranteed.

## Member dashboard (`/dashboard`)

| Build | Config | Data source |
| --- | --- | --- |
| any | `VITE_STAKING_ADDRESS` set | **ProovaStaking contract** — reads from chain, actions are wallet transactions |
| any | `VITE_API_URL` set | Member API (session cookie auth) |
| `npm run dev` | neither | Local **development ledger** — generated demo data, clearly labelled, with scenario / +24h / reset controls in the sidebar |
| `npm run build` | neither | "Not connected" state. The development ledger is not bundled; no figures are shown |

**Plan rules** live in `src/data/planConfig.js`; **calculations** in `src/lib/plan.js` (integer cents, pure functions). Both mirror the deployed contract's `ProovaMath`; `npm test` checks the previews against those formulas.

### On-chain mode

Copy `.env.example` to `.env.local` and set `VITE_CHAIN_ID`, `VITE_STAKING_ADDRESS` (the proxy), `VITE_DEPLOY_BLOCK` and ideally a dedicated `VITE_RPC_URL`. All `VITE_` values are public.

**Member flow:** Connect wallet (browser wallet, or WalletConnect QR when `VITE_WALLETCONNECT_PROJECT_ID` is set) → sign the EIP-4361 sign-in message → dashboard opens → Stake → *Approve USDT* (exact amount, skipped if already approved) → *Confirm stake*. Each wallet step is shown live in the stake dialog with its explorer link.

- `src/services/wallet.js` — the active EIP-1193 provider (injected or WalletConnect): connect, silent reconnect, account/chain/disconnect events, network switching. Stores only which connector to reconnect.
- `src/services/walletAuth.js` + `src/context/WalletAuthContext.jsx` — Sign-In with Ethereum, verified in the browser (ECDSA, or EIP-1271/ERC-6492 for smart-contract wallets via the RPC). Nonces come from `crypto.getRandomValues`; issued/used nonces and the session live in memory only, so a reload or an account/network switch asks for a new signature. **This is a UI gate for the current tab, not a security boundary** — there is no server, a modified client can skip it, and replay protection doesn't extend beyond the tab. Every financial action is a separate wallet transaction authorised by the contract; the session is never used as permission.
- `src/components/wallet/WalletGate.jsx` — the connect → sign UI, used as the dashboard route guard and on `/sign-in`.
- `src/contracts/proovaStaking.js` — ABI subset used by the DApp (regenerate from the verified source if the implementation is upgraded).
- `src/services/chain.js` — builds the same account snapshot the pages already render, from contract views (`getUserStake`, `getReferralInfo`, `getRank`, `getRewardBreakdown`, `getActiveReferralCount`, neighbour views) plus the contract's events for history. Transactions are simulated first so reverts are explained before the wallet opens, USDT is approved for the exact amount only, and nothing is shown as complete until the receipt confirms. A retry after an unconfirmed transaction waits for the original hash instead of sending again.
- History is read with `eth_getLogs` in `VITE_LOG_BLOCK_RANGE` chunks and cached per wallet in `localStorage`; the last 20 blocks are always re-read so reorgs can't leave stale rows. For large deployments, replace this with an indexer.

| Screen | Contract call |
| --- | --- |
| Stake (first) | `approve` → `stake(amount, referrer)` |
| Restake (stake active) | `approve` → `restake(amount)` (≥ last stake) |
| Restake (cap used up) | `approve` → `stake(amount, storedReferrer)` — the "≥ last stake" floor is enforced by the DApp; the contract does not enforce it on this path |
| Withdrawals | `withdraw(gross)` — 45% you / 45% up-down / 4·3·3% rank pools |
| Daily income | `claimDailyReward()` |
| Rank rewards | `claimRankReward(1 \| 2 \| 3)` |

The deployed contract has no community fund; that page explains this instead of showing figures.

### API contract

All money is integer cents. Mutating requests send an `Idempotency-Key` header; the server must return the original result for a repeated key and `409` for a key reused with a different body. Errors: `{ code, message }`.

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| GET | `/me/account` | — | Full account snapshot (shape: `snapshot()` in `src/services/devLedger.js`), including `serverTime` |
| POST | `/me/stakes` | `{ amountCents }` | One active/pending stake per address |
| POST | `/me/restakes` | `{ amountCents }` | Only when capability is reached; `amountCents >= last stake` |
| POST | `/me/daily-income/claims` | — | Atomic; 24h interval by server time; clipped to remaining capability |
| POST | `/me/withdrawals` | `{ amountCents }` | Checks balance, pending withdrawals and capability; split via `withdrawalBreakdown` |
| PATCH | `/me/profile` | `{ displayName }` | |

Mutations respond `{ transactionId, status, amountCents, ..., account }`. `src/services/devLedger.js` is a working reference for the validation order and settlement behaviour.
