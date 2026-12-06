import type { Hex } from "viem";

/** Hedera testnet addresses verified on 2026-12-06 (see HACKATHON-PRD.md, spike results). */

export const TOKENS = {
  WHBAR: { id: "0.0.15058", decimals: 8 },
  USDC: { id: "0.0.5449", decimals: 6 },
} as const;

export const SAUCERSWAP = {
  factoryV2: "0.0.1197038",
  routerV2: "0.0.1414040",
  quoterV2: "0.0.1390002",
  positionManager: "0.0.1308184",
  lpNftToken: "0.0.1310436",
  whbarContract: "0.0.15057",
} as const;

/** WHBAR/USDC 0.3% pool. token0 = USDC, token1 = WHBAR (sorted by address). */
export const POOL = {
  id: "0.0.9283328",
  address: "0x914B98992d7eD602D1f5d9084ECe8160Fc0e741a" as Hex,
  fee: 3000,
  tickSpacing: 60,
} as const;

export const ORACLES = {
  // Push oracle; updates hourly or on a 5% move.
  supra: { address: "0x6Cd59830AAD978446e6cc7f6cc173aF7656Fb917" as Hex, maxAgeSec: 2 * 3600, pairs: { HBAR_USDT: 75n, HBAR_USD: 432n } },
  // AggregatorV3 proxies; 24 h heartbeat plus deviation updates.
  chainlink: {
    maxAgeSec: 25 * 3600,
    feeds: {
      HBAR_USD: "0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a" as Hex,
      USDC_USD: "0xb632a7e7e02d76c0Ce99d9C62c7a2d1B5F92B6B5" as Hex,
    },
  },
  // Hermes needs an API key since 2026-08-26; on-chain testnet prices are months stale.
  pyth: { hermes: "https://pyth.dourolabs.app/hermes", maxAgeSec: 120, feeds: { HBAR_USD: "0x3728e591097635310e6341af53db8b7ee42da9b3a8d918f9463ce9cca886dfbd" } },
} as const;
