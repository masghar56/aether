// @ts-check
/**
 * Edge states in a real browser (Chromium), against the local stack (`pnpm dev:local`):
 *   rpc-down     every request to the chain's RPC fails
 *   wrong-chain  the wallet is on a chain with no Aether deployment (Ethereum mainnet)
 *   locked       the wallet locks mid-session (accountsChanged [])
 *   empty-farm   the farm's reward balance is 0 (set with hardhat_setStorageAt, then reverted)
 *   zero-balance an account that holds nothing on any chain
 *   no-history   a first visit: empty localStorage
 * For each page it checks that no raw error text reaches the screen (bare error strings,
 * "undefined", NaN…), that the page explains the state, and saves a screenshot to look at.
 *
 *   node apps/web/scripts/edge-check.mjs [--only rpc-down,locked] [--out <dir>]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { encodeAbiParameters, keccak256 } from "viem";
import { connectTestWallet, DEV_ACCOUNT, injectWallet, LOCAL_RPC } from "./lib/testWallet.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = arg("base") ?? "http://localhost:5173";
const OUT = arg("out") ?? path.join(HERE, "../../../.edge-check");
const ONLY = arg("only")?.split(",");
fs.mkdirSync(OUT, { recursive: true });

/** Text that must never be shown to a user. */
const RAW =
  /HttpRequestError|Failed to fetch|fetch failed|Details:|Version: viem|TypeError|ReferenceError|\bundefined\b|\bNaN\b|\[object Object\]|ExecutionError|Request body|Internal JSON-RPC|Unexpected token/;
/** An account that holds nothing anywhere (no tokens, no ETH, no history). */
const EMPTY_ACCOUNT = "0x1111111111111111111111111111111111111111";

const problems = [];
const ok = (m) => console.log(`  ok   ${m}`);
const bad = (m) => {
  problems.push(m);
  console.log(`  FAIL ${m}`);
};

async function rpc(method, params = []) {
  const r = await fetch(LOCAL_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

/** Visits a page, waits for reads to settle, then checks + screenshots it. */
async function check(page, state, route, explains, { settle = 4000, inApp = false } = {}) {
  // inApp: follow the nav link instead of reloading (a reload re-injects a fresh test wallet).
  if (inApp) await page.locator(`nav a[href="${route}"]`).first().click();
  else await page.goto(`${BASE}${route}`);
  await page.waitForTimeout(settle);
  const text = await page.evaluate(() => document.body.innerText);
  const shot = path.join(OUT, `${state}${route.replace(/[/?=&]+/g, "_")}.png`);
  await page.screenshot({ path: shot, fullPage: true });
  const raw = text.match(RAW);
  if (raw)
    bad(
      `${state} ${route}: raw error text on screen: "${text.slice(Math.max(0, raw.index - 60), raw.index + 80).replace(/\s+/g, " ")}"`,
    );
  if (explains.test(text)) ok(`${state} ${route}: ${explains}`);
  else
    bad(
      `${state} ${route}: expected ${explains}; screen: ${text.replace(/\s+/g, " ").slice(0, 200)}`,
    );
  return text;
}

async function newPage(
  browser,
  { account = DEV_ACCOUNT, chainId, connect = true, offline = false } = {},
) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  if (offline)
    await ctx.route(/127\.0\.0\.1:8545|localhost:8545/, (r) => r.abort("connectionrefused"));
  await ctx.addInitScript(injectWallet, {
    rpc: LOCAL_RPC,
    account,
    ...(chainId ? { chainId } : {}),
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => bad(`uncaught page error: ${e.message}`));
  if (connect) await connectTestWallet(page, BASE);
  return { ctx, page };
}

const STATES = {
  async "rpc-down"(browser) {
    const { ctx, page } = await newPage(browser, { offline: true });
    const down = /Can't reach .*RPC isn't answering/;
    for (const r of [
      "/swap",
      "/pools",
      "/farms",
      "/portfolio",
      "/analytics",
      "/faucet",
      "/liquidity",
    ])
      await check(page, "rpc-down", r, down, { settle: 9000 });
    await ctx.close();
  },

  async "wrong-chain"(browser) {
    const { ctx, page } = await newPage(browser, { chainId: "0x1" });
    const explain = /isn't (deployed|available)|not supported|switch to|wrong network|unsupported/i;
    for (const r of ["/swap", "/farms", "/faucet", "/liquidity", "/portfolio"])
      await check(page, "wrong-chain", r, explain);
    // The way out works: the banner's switch button moves the wallet to a deployed chain.
    await page.goto(`${BASE}/swap`);
    const sw = page.getByRole("button", { name: /^Switch to/ }).first();
    if (
      await sw.waitFor({ timeout: 5000 }).then(
        () => true,
        () => false,
      )
    ) {
      await sw.click();
      await page.waitForTimeout(1500);
      const still = await page.getByRole("button", { name: /^Switch to/ }).count();
      if (!still) ok("wrong-chain: 'Switch to …' moved the wallet and the banner went away");
      else bad("wrong-chain: the switch button did not clear the banner");
    } else bad("wrong-chain: no 'Switch to …' button");
    await ctx.close();
  },

  async locked(browser) {
    const { ctx, page } = await newPage(browser);
    await page.goto(`${BASE}/swap`);
    await page.waitForTimeout(2000);
    await page.getByLabel("You pay").fill("5");
    await page.evaluate(() => /** @type {any} */ (window).ethereum._lock());
    await page.waitForTimeout(1500);
    const text = await page.evaluate(() => document.body.innerText);
    await page.screenshot({ path: path.join(OUT, "locked_swap.png"), fullPage: true });
    if (/Connect wallet/.test(text)) ok("locked /swap: back to 'Connect wallet' without a reload");
    else bad("locked /swap: still looks connected");
    if (/0xf39F/.test(text)) bad("locked: the old address is still shown");
    if (RAW.test(text)) bad("locked /swap: raw error text");
    for (const r of ["/farms", "/portfolio", "/faucet"])
      await check(page, "locked", r, /Connect (a |your )?wallet/i, { inApp: true, settle: 1500 });
    await ctx.close();
  },

  async "empty-farm"(browser) {
    const dep = JSON.parse(
      fs.readFileSync(
        path.join(HERE, "../../../packages/contracts/deployments/31337.json"),
        "utf8",
      ),
    );
    const aeth = dep.tokens.find((t) => t.symbol === "AETH").address;
    const farm = dep.contracts.farm;
    const balOf = async () =>
      BigInt(
        await rpc("eth_call", [
          { to: aeth, data: "0x70a08231" + farm.slice(2).toLowerCase().padStart(64, "0") },
          "latest",
        ]),
      );
    const before = await balOf();
    // Find the ERC20 _balances slot by matching storage against balanceOf.
    let slotKey;
    for (let slot = 0n; slot < 10n && !slotKey; slot++) {
      const key = keccak256(
        encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [farm, slot]),
      );
      if (BigInt(await rpc("eth_getStorageAt", [aeth, key, "latest"])) === before) slotKey = key;
    }
    if (!slotKey) return bad("empty-farm: couldn't locate the AETH balance slot");
    const snap = await rpc("evm_snapshot");
    try {
      await rpc("hardhat_setStorageAt", [aeth, slotKey, "0x" + "0".repeat(64)]);
      await rpc("evm_mine");
      if ((await balOf()) !== 0n) return bad("empty-farm: balance not zeroed");
      const { ctx, page } = await newPage(browser);
      await check(
        page,
        "empty-farm",
        "/farms",
        /(out of|no) (rewards|AETH)|empty|ran out|unfunded/i,
      );
      await check(page, "empty-farm", "/pools", /Pools/);
      await ctx.close();
    } finally {
      await rpc("evm_revert", [snap]);
      await rpc("evm_mine");
    }
    ok(
      `empty-farm: state restored (farm holds ${before} wei AETH again: ${(await balOf()) === before})`,
    );
  },

  async "zero-balance"(browser) {
    const { ctx, page } = await newPage(browser, { account: EMPTY_ACCOUNT });
    await page.goto(`${BASE}/swap`);
    await page.waitForTimeout(2500);
    await page.getByLabel("You pay").fill("5");
    await page.waitForTimeout(2500);
    const swapText = await page.evaluate(() => document.body.innerText);
    const shot = path.join(OUT, "zero-balance_swap_typed.png");
    await page.screenshot({ path: shot, fullPage: true });
    if (/Insufficient/.test(swapText))
      ok("zero-balance /swap: the button says the balance is insufficient");
    else bad("zero-balance /swap: no insufficient-balance state");
    if (/faucet/i.test(swapText)) ok("zero-balance /swap: points to the faucet");
    else bad("zero-balance /swap: no way forward (faucet) offered");
    await check(page, "zero-balance", "/portfolio", /\$0\.00|nothing|no (tokens|holdings)|empty/i);
    await check(page, "zero-balance", "/farms", /add liquidity|get LP/i);
    await check(page, "zero-balance", "/liquidity", /no (positions|liquidity)|add liquidity/i);
    await check(page, "zero-balance", "/faucet", /claim|gas|faucet/i);
    await ctx.close();
  },

  async "no-history"(browser) {
    const { ctx, page } = await newPage(browser, { account: EMPTY_ACCOUNT });
    await check(
      page,
      "no-history",
      "/swap",
      /no (recent )?(activity|swaps|transactions)|nothing yet/i,
    );
    await check(
      page,
      "no-history",
      "/portfolio",
      /no (recent )?(activity|transactions)|nothing yet/i,
    );
    await ctx.close();
  },
};

async function main() {
  const browser = await chromium.launch();
  for (const [name, run] of Object.entries(STATES)) {
    if (ONLY && !ONLY.includes(name)) continue;
    console.log(`\n${name}`);
    try {
      await run(browser);
    } catch (e) {
      bad(`${name} threw: ${String(e).split("\n")[0]}`);
    }
  }
  await browser.close();
  console.log(`\n${problems.length} problem(s); screenshots in ${OUT}`);
  if (problems.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
