/**
 * Resumable, idempotent Aether deploy.
 *
 *   pnpm contracts deploy:<chain>          # dry run: plan + cost estimate, sends nothing
 *   pnpm contracts deploy:<chain> --yes    # deploy (or resume an interrupted deploy)
 *
 * Network comes from HARDHAT_NETWORK (set by the package.json scripts). Arguments can't go
 * through `hardhat run`, which is why these scripts run under ts-node.
 */
import hre from "hardhat";
import { parseArgs } from "./lib/args";
import { deployAether } from "./lib/deployAether";
import { DEFAULT_DEPLOYMENTS_DIR } from "./lib/deploymentFile";

async function main() {
  const args = parseArgs();
  await hre.run("compile", { quiet: true });
  await deployAether(hre, {
    deploymentsDir: args.get("out") ?? DEFAULT_DEPLOYMENTS_DIR,
    confirm: args.has("yes"),
  });
}

main().catch((err: unknown) => {
  console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
  console.error("  Re-running the same command resumes from the last completed step.");
  process.exitCode = 1;
});
