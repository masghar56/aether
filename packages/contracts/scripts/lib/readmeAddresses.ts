import fs from "node:fs";
import path from "node:path";
import { getChainById } from "../../config/chains";
import { deploymentSchema, type Deployment } from "../../config/deployment";

export const BEGIN_MARKER =
  "<!-- deployed-addresses:begin (generated: pnpm contracts readme:addresses) -->";
export const END_MARKER = "<!-- deployed-addresses:end -->";

/**
 * The complete public deployments in `dir` (deployments/<chainId>.json), sorted by chain id.
 * Local (31337), partial and invalid files are left out: the README lists what anyone can use.
 */
export function readPublicDeployments(dir: string): Deployment[] {
  const out: Deployment[] = [];
  for (const file of fs.readdirSync(dir)) {
    const m = /^(\d+)\.json$/.exec(file);
    if (!m || !getChainById(Number(m[1]))) continue;
    const parsed = deploymentSchema.safeParse(
      JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")),
    );
    if (parsed.success) out.push(parsed.data);
  }
  return out.sort((a, b) => a.chainId - b.chainId);
}

const link = (chainId: number, address: string) => {
  const chain = getChainById(chainId);
  const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
  return chain ? `[\`${short}\`](${chain.explorer.url}/address/${address})` : `\`${address}\``;
};

/** The markdown between the markers: one table of core contracts, then tokens and pairs. */
export function addressesMarkdown(deployments: readonly Deployment[]): string {
  if (deployments.length === 0)
    return [
      "_No public deployment yet._ Every chain is configured, but the deployer hasn't been funded",
      "from the faucets, so nothing is live on a public testnet. Run it locally with",
      "`pnpm dev:local`; this table fills itself in from `packages/contracts/deployments/` after",
      "the first `deploy:<chain> --yes`.",
    ].join("\n");
  const lines = [
    "| Chain | Factory | Router | Wrapped native | MasterFarm | Deployed |",
    "| ----- | ------- | ------ | -------------- | ---------- | -------- |",
  ];
  for (const d of deployments) {
    const c = d.contracts;
    lines.push(
      `| ${getChainById(d.chainId)?.name ?? d.name} (${d.chainId}) | ${link(d.chainId, c.factory)} | ${link(d.chainId, c.router)} | ${link(d.chainId, c.weth)} | ${link(d.chainId, c.farm)} | ${d.deployedAt.slice(0, 10)} |`,
    );
  }
  for (const d of deployments) {
    lines.push(
      "",
      `<details><summary>${getChainById(d.chainId)?.name ?? d.name}: tokens and pairs</summary>`,
      "",
      "| Token | Address | | Pair (farm pid) | Address |",
      "| ----- | ------- | - | --------------- | ------- |",
    );
    const n = Math.max(d.tokens.length, d.pairs.length);
    for (let i = 0; i < n; i++) {
      const t = d.tokens[i];
      const p = d.pairs[i];
      lines.push(
        `| ${t ? t.symbol : ""} | ${t ? link(d.chainId, t.address) : ""} | | ${p ? `${p.label} (${p.pid})` : ""} | ${p ? link(d.chainId, p.address) : ""} |`,
      );
    }
    lines.push("", "</details>");
  }
  return lines.join("\n");
}

/** Replaces the marked section of `readme`; throws if the markers are missing. */
export function replaceAddressesSection(readme: string, body: string): string {
  const a = readme.indexOf(BEGIN_MARKER);
  const b = readme.indexOf(END_MARKER);
  if (a < 0 || b < a) throw new Error(`README has no ${BEGIN_MARKER} … ${END_MARKER} section`);
  return `${readme.slice(0, a + BEGIN_MARKER.length)}\n\n${body}\n\n${readme.slice(b)}`;
}
