/**
 * Regenerates the "Deployed addresses" table in the root README from deployments/*.json.
 *
 *   pnpm contracts readme:addresses           # rewrite README.md
 *   pnpm contracts readme:addresses --check   # exit 1 if README.md is out of date
 */
import fs from "node:fs";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import { parseArgs } from "./lib/args";
import { DEFAULT_DEPLOYMENTS_DIR } from "./lib/deploymentFile";
import {
  addressesMarkdown,
  readPublicDeployments,
  replaceAddressesSection,
} from "./lib/readmeAddresses";

const README = path.resolve(__dirname, "../../../README.md");

async function main() {
  const args = parseArgs();
  const deployments = readPublicDeployments(args.get("deployments") ?? DEFAULT_DEPLOYMENTS_DIR);
  const before = fs.readFileSync(README, "utf8");
  // Through Prettier (repo config), so the written README is what `pnpm format:check` expects
  // (it pads table columns) and --check compares like with like.
  const after = await format(replaceAddressesSection(before, addressesMarkdown(deployments)), {
    ...(await resolveConfig(README)),
    filepath: README,
  });
  if (args.has("check")) {
    if (after !== before) {
      console.error(
        "README.md's deployed-addresses table is stale: run pnpm contracts readme:addresses",
      );
      process.exitCode = 1;
    } else console.log("README.md addresses are up to date.");
    return;
  }
  fs.writeFileSync(README, after);
  console.log(`README.md: ${deployments.length} public deployment(s) listed.`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
