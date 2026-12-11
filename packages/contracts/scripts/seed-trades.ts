/**
 * Random swaps to give the charts real history.
 *
 *   pnpm contracts seed:<chain> --count 120 --delay 60000 [--seed 42]
 *
 * History spans exactly as long as this runs; nothing is backdated (see lib/seedTrades.ts).
 */
import hre from "hardhat";
import { parseArgs } from "./lib/args";
import { seedTrades } from "./lib/seedTrades";
import { DEFAULT_DEPLOYMENTS_DIR } from "./lib/deploymentFile";

async function main() {
  const args = parseArgs();
  const seed = args.get("seed");
  await seedTrades(hre, {
    deploymentsDir: args.get("out") ?? DEFAULT_DEPLOYMENTS_DIR,
    count: args.int("count", 20),
    delayMs: args.int("delay", 0),
    ...(seed !== undefined ? { seed: Number(seed) } : {}),
  });
}

main().catch((err: unknown) => {
  console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
