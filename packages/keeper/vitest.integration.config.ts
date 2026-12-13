import { defineConfig } from "vitest/config";

/**
 * Integration: a fresh hardhat node, the real deploy, a mock Chainlink aggregator we control, and
 * real keeper cycles against it (see test-integration/globalSetup.ts).
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test-integration/**/*.integration.test.ts"],
    globalSetup: ["./test-integration/globalSetup.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 300_000,
  },
});
