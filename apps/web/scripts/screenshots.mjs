// @ts-check
/**
 * Renders every page at 1440px and 390px against the LOCAL stack and saves PNGs to
 * docs/screenshots/ (repo root). Needs `pnpm dev:local` running (node :8545 + Vite :5173).
 *
 *   node apps/web/scripts/screenshots.mjs [--reduced-motion] [--out <dir>] [--only swap,farms,og]
 *
 * A test wallet is injected (EIP-6963 + window.ethereum) that forwards every request to the
 * local hardhat node, which signs with its unlocked dev account #0 (the deployer: it holds LP,
 * tokens and AETH). So the connected states are real reads, not mocks. Local chain only.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { connectTestWallet, DEV_ACCOUNT, injectWallet, LOCAL_RPC } from "./lib/testWallet.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const OUT = path.resolve(opt("out") ?? path.join(ROOT, "docs", "screenshots"));
const BASE = opt("base") ?? "http://localhost:5173";
const only = opt("only")?.split(",");

const PAGES = [
  ["swap", "/swap"],
  ["liquidity", "/liquidity"],
  ["add-liquidity", "/liquidity/add?a=USDC&b=USDT"],
  ["pools", "/pools"],
  ["farms", "/farms"],
  ["portfolio", "/portfolio"],
  ["faucet", "/faucet"],
  ["analytics", "/analytics"],
  ["wrap", "/wrap"],
];
const VIEWPORTS = [
  ["desktop", { width: 1440, height: 900 }],
  ["mobile", { width: 390, height: 844 }],
];

/**
 * apps/web/public/og-image.png (1200×630 link preview: the Swap page with a live quote) and
 * apple-touch-icon.png (180×180, rendered from favicon.svg). Referenced by index.html.
 */
async function socialImages(browser) {
  const pub = path.join(ROOT, "apps/web/public");
  const ctx = await browser.newContext({
    viewport: { width: 1200, height: 630 },
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(injectWallet, { rpc: LOCAL_RPC, account: DEV_ACCOUNT });
  const page = await ctx.newPage();
  await connectTestWallet(page, BASE);
  await page.goto(`${BASE}/swap`);
  await page.waitForTimeout(2000);
  await page.getByLabel("You pay").fill("250");
  await page
    .getByText("Minimum received")
    .waitFor({ timeout: 15_000 })
    .catch(() => undefined);
  await page.waitForTimeout(800);
  await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur());
  await page.screenshot({ path: path.join(pub, "og-image.png") });
  const icon = await browser.newPage({ viewport: { width: 180, height: 180 } });
  const svg = fs.readFileSync(path.join(pub, "favicon.svg"), "utf8");
  await icon.setContent(
    `<html><body style="margin:0;background:#05070e">${svg.replace("<svg ", '<svg width="180" height="180" ')}</body></html>`,
  );
  await icon.screenshot({ path: path.join(pub, "apple-touch-icon.png") });
  await ctx.close();
  console.log("saved apps/web/public/og-image.png, apple-touch-icon.png");
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const reduced = flag("reduced-motion");
  const browser = await chromium.launch();
  const problems = [];
  for (const [vpName, viewport] of VIEWPORTS) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    await context.addInitScript(injectWallet, { rpc: LOCAL_RPC, account: DEV_ACCOUNT });
    const page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`[${vpName}] console: ${m.text().slice(0, 200)}`);
    });
    page.on("pageerror", (e) => problems.push(`[${vpName}] pageerror: ${e.message}`));

    await connectTestWallet(page, BASE);

    for (const [name, route] of PAGES) {
      if (only && !only.includes(name)) continue;
      await page.goto(`${BASE}${route}`);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.waitForTimeout(2500); // reads, scans, count-ups settle
      // Horizontal overflow = something is wider than the viewport.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      if (overflow > 1) problems.push(`[${vpName}] ${name}: page overflows by ${overflow}px`);
      const file = path.join(OUT, `${name}-${vpName}${reduced ? "-reduced" : ""}.png`);
      await page.screenshot({ path: file, fullPage: true });
      console.log(`saved ${path.relative(ROOT, file)}`);
    }
    await context.close();
  }
  if (!only || only.includes("og")) await socialImages(browser);
  await browser.close();
  if (problems.length) {
    console.log("\nProblems seen:");
    for (const p of [...new Set(problems)]) console.log(`  - ${p}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
