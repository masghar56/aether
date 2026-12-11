/**
 * The TestToken set phase 5 deploys on every chain (see contracts/tokens/TestToken.sol).
 * Names say "Aether Test" so nobody mistakes them for the real assets.
 */

export type TestTokenRole = "market" | "reward";

export interface TestTokenConfig {
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  /** "reward" = AETH, the farm's reward / governance token. Exactly one token has it. */
  readonly role: TestTokenRole;
}

export const TEST_TOKENS = [
  { symbol: "USDC", name: "Aether Test USDC", decimals: 6, role: "market" },
  { symbol: "USDT", name: "Aether Test USDT", decimals: 6, role: "market" },
  { symbol: "DAI", name: "Aether Test DAI", decimals: 18, role: "market" },
  { symbol: "WBTC", name: "Aether Test WBTC", decimals: 8, role: "market" },
  { symbol: "LINK", name: "Aether Test LINK", decimals: 18, role: "market" },
  { symbol: "AETH", name: "Aether", decimals: 18, role: "reward" },
] as const satisfies readonly TestTokenConfig[];

export type TestTokenSymbol = (typeof TEST_TOKENS)[number]["symbol"];

function rewardToken(): TestTokenConfig {
  const t = TEST_TOKENS.find((x) => x.role === "reward");
  if (!t) throw new Error("TEST_TOKENS needs exactly one token with role 'reward'");
  return t;
}

/** The farm's reward token (AETH). */
export const REWARD_TOKEN: TestTokenConfig = rewardToken();
