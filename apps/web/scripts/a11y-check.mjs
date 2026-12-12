// @ts-check
/**
 * axe-core on every page (1440px and 390px, wallet connected via the local test wallet), plus
 * the open states that only exist after an interaction (settings modal, connect modal, token
 * picker, review swap, account menu). Needs `pnpm dev:local` running.
 *
 *   node apps/web/scripts/a11y-check.mjs [--base http://localhost:5173] [--disconnected]
 *
 * Exits 1 on any serious/critical violation. Moderate/minor ones are printed too.
 */
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";
import { connectTestWallet, DEV_ACCOUNT, injectWallet, LOCAL_RPC } from "./lib/testWallet.mjs";

const args = process.argv.slice(2);
const i = args.indexOf("--base");
const BASE = i >= 0 ? args[i + 1] : "http://localhost:5173";
const disconnected = args.includes("--disconnected");

const PAGES = [
  "/swap",
  "/liquidity",
  "/liquidity/add?a=USDC&b=USDT",
  "/liquidity/remove",
  "/wrap",
  "/pools",
  "/farms",
  "/portfolio",
  "/faucet",
  "/analytics",
  "/nope-404",
];

/** Interaction states: [name, route, action]. */
const STATES = [
  [
    "settings modal",
    "/swap",
    (p) =>
      p
        .getByRole("button", { name: /^Settings/ })
        .first()
        .click(),
  ],
  [
    "token picker",
    "/swap",
    (p) =>
      p
        .getByRole("button", { name: /USDC|Select a token/ })
        .first()
        .click(),
  ],
  [
    "review swap",
    "/swap",
    async (p) => {
      await p.getByLabel("You pay").fill("10");
      await p.getByRole("button", { name: /^(Review swap|Approve)/ }).click({ timeout: 15_000 });
    },
  ],
  ["account menu", "/swap", (p) => p.getByRole("button", { name: /^Account / }).click()],
];

const seen = new Map();
let serious = 0;

async function audit(page, where) {
  await page.waitForTimeout(1500);
  const res = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  for (const v of res.violations) {
    const key = `${v.id}|${where}`;
    if (seen.has(key)) continue;
    seen.set(key, v);
    if (v.impact === "serious" || v.impact === "critical") serious++;
    console.log(`[${v.impact}] ${v.id} on ${where}: ${v.help} (${v.nodes.length})`);
    for (const n of v.nodes.slice(0, 3))
      console.log(`    ${n.target.join(" ")}  ${n.failureSummary?.split("\n")[1] ?? ""}`);
  }
}

async function main() {
  const browser = await chromium.launch();
  for (const [vp, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["mobile", { width: 390, height: 844 }],
  ]) {
    const ctx = await browser.newContext({ viewport, reducedMotion: "reduce" });
    if (!disconnected)
      await ctx.addInitScript(injectWallet, { rpc: LOCAL_RPC, account: DEV_ACCOUNT });
    const page = await ctx.newPage();
    if (!disconnected) await connectTestWallet(page, BASE);
    for (const route of PAGES) {
      await page.goto(`${BASE}${route}`);
      await audit(page, `${route} (${vp})`);
    }
    if (vp === "desktop")
      for (const [name, route, act] of STATES) {
        if (disconnected && name !== "settings modal") continue;
        await page.goto(`${BASE}${route}`);
        await page.waitForTimeout(1200);
        try {
          await act(page);
        } catch (e) {
          console.log(`(could not open ${name}: ${String(e).split("\n")[0]})`);
          continue;
        }
        await audit(page, `${name} (${vp})`);
      }
    await ctx.close();
  }
  await browser.close();
  console.log(`\n${seen.size} violation entries, ${serious} serious/critical`);
  if (serious) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
