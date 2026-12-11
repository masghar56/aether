import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

/**
 * Swap integration tests: real contracts on a real local node (see test-integration/globalSetup).
 * Node environment, one file at a time, generous timeouts for the deploy.
 */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "node",
      include: ["src/**/*.integration.test.{ts,tsx}"],
      setupFiles: ["./src/test/setup.ts"],
      globalSetup: ["./test-integration/globalSetup.ts"],
      fileParallelism: false,
      testTimeout: 60_000,
      hookTimeout: 180_000,
    },
  }),
);
