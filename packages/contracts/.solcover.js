// solidity-coverage config: `pnpm contracts coverage`
module.exports = {
  // Test-only helpers aren't product code and shouldn't count toward coverage.
  skipFiles: ["mocks/"],
  // Instrumentation turns the optimizer off, which can cause "stack too deep" in
  // AetherPair.swap / router permit functions; this keeps a minimal Yul optimizer on.
  configureYulOptimizer: true,
};
