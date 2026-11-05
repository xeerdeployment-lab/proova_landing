import { createPublicClient, defineChain, getAddress, http, isAddress } from "viem";
import { bsc, bscTestnet } from "viem/chains";

/** Network, contract and RPC configuration shared by the wallet, sign-in and contract modules. */
const env = import.meta.env;
const knownChains = { [bsc.id]: bsc, [bscTestnet.id]: bscTestnet };
export const chainId = Number(env.VITE_CHAIN_ID || bsc.id);
// viem's default BSC-testnet endpoint rejects eth_getLogs, which history needs; publicnode serves it.
const fallbackRpc = { [bscTestnet.id]: "https://bsc-testnet-rpc.publicnode.com" };
export const rpcUrl = env.VITE_RPC_URL || fallbackRpc[chainId] || knownChains[chainId]?.rpcUrls.default.http[0];
export const explorerUrl = (env.VITE_EXPLORER_URL || knownChains[chainId]?.blockExplorers?.default.url || "").replace(/\/$/, "");

export const chain =
  knownChains[chainId] ??
  defineChain({
    id: chainId,
    name: env.VITE_CHAIN_NAME || `Chain ${chainId}`,
    nativeCurrency: { name: "Native", symbol: env.VITE_NATIVE_SYMBOL || "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });

export const stakingAddress = isAddress(env.VITE_STAKING_ADDRESS ?? "") ? getAddress(env.VITE_STAKING_ADDRESS) : null;
export const deployBlock = env.VITE_DEPLOY_BLOCK ? BigInt(env.VITE_DEPLOY_BLOCK) : null;
export const logRange = BigInt(env.VITE_LOG_BLOCK_RANGE || 5_000);
export const walletConnectProjectId = env.VITE_WALLETCONNECT_PROJECT_ID || "";

export const publicClient = createPublicClient({ chain, transport: http(rpcUrl, { batch: { batchSize: 40 } }) });

export const txUrl = (hash) => (explorerUrl ? `${explorerUrl}/tx/${hash}` : null);
