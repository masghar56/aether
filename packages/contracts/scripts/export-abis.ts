/**
 * Emits ABIs + deployments into apps/web/src/generated/ as typed TS.
 *
 *   pnpm contracts export-abis            # public chains only
 *   pnpm contracts export-abis --local    # also chain 31337 (gitignored output)
 */
import hre from "hardhat";
import { parseArgs } from "./lib/args";
import { DEFAULT_DEPLOYMENTS_DIR } from "./lib/deploymentFile";
import { DEFAULT_WEB_GENERATED_DIR, exportAbis } from "./lib/exportAbis";

async function main() {
  const args = parseArgs();
  await hre.run("compile", { quiet: true });
  await exportAbis(hre, {
    deploymentsDir: args.get("deployments") ?? DEFAULT_DEPLOYMENTS_DIR,
    outDir: args.get("out") ?? DEFAULT_WEB_GENERATED_DIR,
    includeLocal: args.has("local"),
  });
}

main().catch((err: unknown) => {
  console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
