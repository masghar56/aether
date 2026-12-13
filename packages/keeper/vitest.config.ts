import { defineConfig } from "vitest/config";

/** Unit tests: pure math, planning and feed checks. No chain. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
