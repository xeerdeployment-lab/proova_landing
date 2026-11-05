import { createWalletClient, custom, getAddress, isAddressEqual } from "viem";
import { createSiweMessage, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { chain, chainId, publicClient } from "./chainConfig";
import { ApiError } from "./errors";
import { getProvider } from "./wallet";

/**
 * Sign-In with Ethereum (EIP-4361), verified in this browser.
 *
 * What it proves: whoever is using this tab controls the wallet. What it does not: there is no
 * server, so the resulting session is a UI gate for this tab only. A modified client can skip it.
 * Every financial action is still a separate wallet transaction that the contract authorises; the
 * session is never used as permission for anything on-chain.
 *
 * Nonces come from Web Crypto. Issued and used nonces live in memory for this tab, so a signature
 * can't be replayed here — that guarantee doesn't extend to other tabs, devices or modified clients.
 */

export const messageTtlMs = 10 * 60_000;
export const sessionTtlMs = 12 * 60 * 60_000;

const issued = new Map();
const consumed = new Set();

const statement =
  "Sign in to PROOVA with this wallet. This signature only proves you control it: it is not a transaction, costs no gas and approves nothing.";

/** 128 bits from the platform CSPRNG, hex-encoded (SIWE nonces must be alphanumeric, 8+ chars). */
export function createNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const site = () => ({ domain: window.location.host, uri: window.location.origin });

export function buildSignInMessage({ address, now = new Date() }) {
  const nonce = createNonce();
  const message = createSiweMessage({
    ...site(),
    address: getAddress(address),
    chainId,
    version: "1",
    nonce,
    statement,
    issuedAt: now,
    expirationTime: new Date(now.getTime() + messageTtlMs),
  });
  issued.set(nonce, message);
  return { message, nonce };
}

const invalid = (message) => new ApiError("invalid_signature", message, 0);

/**
 * Accepts the signature only if this page issued the exact message, it hasn't been used, it names
 * this site, wallet and chain, it is inside its validity window, and the signature recovers to the
 * wallet (ECDSA for EOAs; EIP-1271 / ERC-6492 for smart-contract wallets, via the chain RPC).
 */
export async function verifySignIn({ message, signature, address, now = new Date() }) {
  let fields;
  try {
    fields = parseSiweMessage(message);
  } catch {
    throw invalid("The signed message isn't a valid sign-in request.");
  }
  const { domain, uri } = site();
  if (fields.nonce && consumed.has(fields.nonce)) throw invalid("This sign-in request has already been used.");
  if (!fields.nonce || issued.get(fields.nonce) !== message) throw invalid("This sign-in request wasn't issued by this page.");
  if (!fields.address || !isAddressEqual(fields.address, address)) throw invalid("The message was signed for a different wallet.");
  if (fields.chainId !== chain.id) throw invalid(`The message names a different network than ${chain.name}.`);
  if (fields.domain !== domain || fields.uri !== uri) throw invalid("The message was issued for a different site.");
  if (fields.expirationTime && now >= fields.expirationTime) {
    issued.delete(fields.nonce);
    throw new ApiError("expired", "The sign-in request expired. Sign a new one.", 0);
  }
  if (!validateSiweMessage({ message: fields, address, domain, nonce: fields.nonce, time: now })) throw invalid("The sign-in request isn't valid yet.");

  let valid = false;
  try {
    valid = await publicClient.verifySiweMessage({ message, signature, address, domain, nonce: fields.nonce, time: now });
  } catch {
    throw new ApiError("network", "The signature couldn't be checked because the network didn't respond. Try again.", 0);
  }
  if (!valid) throw invalid("The signature doesn't match this wallet.");

  issued.delete(fields.nonce);
  consumed.add(fields.nonce);
  return {
    address: getAddress(address),
    chainId: chain.id,
    signedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + sessionTtlMs).toISOString(),
  };
}

/** Asks the connected wallet to sign the message (personal_sign). */
export async function requestSignature({ message, address }) {
  const client = createWalletClient({ account: getAddress(address), chain, transport: custom(getProvider()) });
  try {
    return await client.signMessage({ account: getAddress(address), message });
  } catch (error) {
    if (error?.code === 4001 || error?.cause?.code === 4001 || /reject|denied/i.test(error?.message ?? "")) {
      throw new ApiError("rejected", "You declined the signature. Nothing was shared or sent.", 0);
    }
    throw new ApiError("sign_failed", error?.shortMessage ?? error?.message ?? "The wallet couldn't sign the message.", 0);
  }
}
