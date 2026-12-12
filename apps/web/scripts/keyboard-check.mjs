// @ts-check
/**
 * Walks the three main flows with the KEYBOARD ONLY (Tab / Shift+Tab / Enter / Space / Escape and
 * typing) against the local stack, using the local test wallet (it signs through the node):
 *   1. swap: amount → approve (if needed) → review modal → confirm → done
 *   2. add liquidity: amount → approvals → add
 *   3. stake: farm card → amount → approve → stake
 * Checks on the way: every target is reachable by Tab; every focused element shows a visible
 * focus indicator; Tab stays inside an open modal (trap) and Escape/Done releases it with focus
 * back on the page; the outcome of each flow lands in a live region (what a screen reader hears).
 *
 *   node apps/web/scripts/keyboard-check.mjs [--base http://localhost:5173]
 */
import { chromium } from "playwright";
import { connectTestWallet, DEV_ACCOUNT, injectWallet, LOCAL_RPC } from "./lib/testWallet.mjs";

const args = process.argv.slice(2);
const bi = args.indexOf("--base");
const BASE = bi >= 0 ? args[bi + 1] : "http://localhost:5173";
const problems = [];
const ok = (msg) => console.log(`  ok   ${msg}`);
const bad = (msg) => {
  problems.push(msg);
  console.log(`  FAIL ${msg}`);
};

/** Describes document.activeElement and whether its focus is visible. */
const focusInfo = () => {
  const el = /** @type {HTMLElement | null} */ (document.activeElement);
  if (!el || el === document.body) return null;
  // The element's own ring, or (field boxes) the ring its wrapper draws via :has(:focus-visible).
  const ringed = (/** @type {Element} */ e) => {
    const cs = getComputedStyle(e);
    return (
      (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) ||
      (cs.boxShadow !== "" && cs.boxShadow !== "none")
    );
  };
  let visible = false;
  for (let e = /** @type {Element | null} */ (el), up = 0; e && up < 4; e = e.parentElement, up++)
    if (ringed(e)) visible = true;
  const name =
    el.getAttribute("aria-label") ||
    (el.labels && el.labels[0]?.textContent) ||
    el.textContent ||
    el.getAttribute("placeholder") ||
    "";
  return {
    tag: el.tagName.toLowerCase(),
    name: name.replace(/\s+/g, " ").trim().slice(0, 60),
    visible,
    inDialog: !!el.closest("[role=dialog]"),
  };
};

/** Presses Tab until the focused element matches; reports focus visibility of each stop. */
async function tabTo(page, re, { max = 80, label = String(re) } = {}) {
  for (let n = 0; n < max; n++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(focusInfo);
    if (!f) continue;
    if (!f.visible) {
      const k = `no visible focus on <${f.tag}> "${f.name}"`;
      if (!problems.includes(k)) bad(k);
    }
    if (re.test(f.name)) return f;
  }
  bad(`not reachable by Tab: ${label}`);
  return null;
}

/** Waits until the focused element's name matches (e.g. a button relabelled after a tx). */
async function waitForText(page, re, timeout = 30_000) {
  await page.getByText(re).first().waitFor({ timeout });
}

/** Everything the persistent announcer has said so far (recorded in the page). */
async function heard(page) {
  return page.evaluate(() => /** @type {any} */ (window).__heard?.join(" | ") ?? "");
}

/** Records every text the app's live regions speak (MutationObserver on the announcer). */
const recordAnnouncements = () => {
  const w = /** @type {any} */ (window);
  w.__heard = [];
  new MutationObserver(() => {
    for (const id of ["announcer-polite", "announcer-assertive"]) {
      const t = document.querySelector(`[data-testid=${id}]`)?.textContent;
      if (t && w.__heard.at(-1) !== t) w.__heard.push(t);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
};

/** Navigates, then starts recording announcements (an init-script observer never fired). */
async function go(page, url) {
  await page.goto(url);
  await page.evaluate(recordAnnouncements);
}

/** Tops the dev account up with test tokens (owner mint, signed by the node). */
async function mintTokens(symbols, amount = 10n ** 24n) {
  const rpc = async (method, params) => {
    const r = await fetch(LOCAL_RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    return j.result;
  };
  const fs = await import("node:fs");
  const dep = JSON.parse(
    fs.readFileSync(
      new URL("../../../packages/contracts/deployments/31337.json", import.meta.url),
      "utf8",
    ),
  );
  for (const sym of symbols) {
    const t = dep.tokens.find((x) => x.symbol === sym);
    const units = amount / 10n ** BigInt(18 - t.decimals);
    // mint(address,uint256)
    const data =
      "0x40c10f19" +
      DEV_ACCOUNT.slice(2).toLowerCase().padStart(64, "0") +
      units.toString(16).padStart(64, "0");
    const hash = await rpc("eth_sendTransaction", [{ from: DEV_ACCOUNT, to: t.address, data }]);
    for (let i = 0; i < 50 && !(await rpc("eth_getTransactionReceipt", [hash])); i++)
      await new Promise((r) => setTimeout(r, 100));
  }
}

async function swapFlow(page) {
  console.log("\n1. Swap (keyboard only)");
  await go(page, `${BASE}/swap`);
  await page.waitForTimeout(1500);
  if (!(await tabTo(page, /^You pay/, { label: "You pay amount" }))) return;
  await page.keyboard.type("3");
  ok("typed an amount into You pay");
  // The action button is disabled (so not in the Tab order) until the quote arrives.
  await page
    .getByRole("button", { name: /^(Approve|Review swap)/ })
    .first()
    .waitFor();
  let btn = await tabTo(page, /^(Approve|Review swap)/, { label: "Approve / Review button" });
  if (!btn) return;
  if (/^Approve/.test(btn.name)) {
    await page.keyboard.press("Enter");
    await waitForText(page, /^Review swap$/);
    ok("approved with Enter");
    // Focus may have moved; find the button again.
    await page.keyboard.press("Shift+Tab");
    btn = await tabTo(page, /^Review swap/, { label: "Review swap" });
    if (!btn) return;
  }
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor();
  const inside = await page.evaluate(focusInfo);
  if (inside?.inDialog) ok(`review modal opened, focus inside ("${inside.name}")`);
  else bad("review modal opened but focus is outside it");
  // Trap: 20 Tabs never leave the dialog.
  let escaped = false;
  for (let n = 0; n < 20; n++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(focusInfo);
    if (f && !f.inDialog) escaped = true;
  }
  if (escaped) bad("Tab left the open review modal");
  else ok("focus trapped in the modal over 20 Tabs");
  if (!(await tabTo(page, /^Confirm swap/, { max: 20, label: "Confirm swap" }))) return;
  await page.keyboard.press("Enter");
  await waitForText(page, /^Swap confirmed$/);
  await page.waitForTimeout(300);
  const live = await heard(page);
  if (/Confirm in your wallet/.test(live) && /Swap confirmed/.test(live))
    ok(`screen reader heard: ${live.slice(0, 140)}`);
  else bad(`lifecycle not announced (heard: ${live.slice(0, 160)})`);
  if (!(await tabTo(page, /^Done$/, { max: 20, label: "Done" }))) return;
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.waitForTimeout(100);
  const after = await page.evaluate(focusInfo);
  if (after && !after.inDialog) ok(`modal closed, focus back on the page ("${after.name}")`);
  else bad("focus lost (on <body>) after closing the modal");
}

async function escapeReleases(page) {
  console.log("\n   Escape on a modal");
  await go(page, `${BASE}/swap`);
  await page.waitForTimeout(1000);
  if (!(await tabTo(page, /^Settings/, { label: "Settings button" }))) return;
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const f = await page.evaluate(focusInfo);
  if (f && /^Settings/.test(f.name)) ok("Escape closes settings and focus returns to its button");
  else bad(`after Escape focus is on ${f ? `"${f.name}"` : "<body>"}, not the Settings button`);
}

async function addLiquidityFlow(page) {
  console.log("\n2. Add liquidity (keyboard only)");
  await go(page, `${BASE}/liquidity/add?a=USDC&b=DAI`);
  await page.waitForTimeout(2000);
  // The first field after the token buttons; tab until an input has focus.
  let field = null;
  for (let n = 0; n < 60 && !field; n++) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => document.activeElement?.tagName === "INPUT")) field = true;
  }
  if (!field) return bad("no amount field reachable by Tab");
  await page.keyboard.type("7");
  ok("typed 7 USDC (DAI follows)");
  await page
    .getByRole("button", { name: /^(Approve|Add liquidity|Create pool)/ })
    .first()
    .waitFor();
  for (let step = 0; step < 4; step++) {
    const btn = await tabTo(page, /^(Approve|Add liquidity|Create pool)/, {
      label: "Approve / Add liquidity",
    });
    if (!btn) return;
    await page.keyboard.press("Enter");
    if (/^Add liquidity|^Create pool/.test(btn.name)) {
      await page
        .waitForFunction(
          () => /confirmed/i.test(/** @type {any} */ (window).__heard?.join(" ") ?? ""),
          undefined,
          { timeout: 30_000 },
        )
        .catch(() => undefined);
      const live = await heard(page);
      if (/Add liquidity confirmed|Liquidity.*confirmed/i.test(live))
        ok(`liquidity added; heard: ${live.slice(-90)}`);
      else bad(`add-liquidity result not announced (heard: ${live.slice(-160)})`);
      return;
    }
    await page
      .getByRole("button", { name: /^(Approve|Add liquidity|Create pool)/ })
      .first()
      .waitFor();
    await page.waitForTimeout(500);
    ok(`"${btn.name}" with Enter`);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
  }
  bad("add liquidity never reached its final step");
}

async function stakeFlow(page) {
  console.log("\n3. Stake (keyboard only)");
  await go(page, `${BASE}/farms`);
  await page.waitForTimeout(2500);
  // The USDC/DAI farm (the dev account holds its LP from the deploy and from step 2).
  const card = page.getByRole("region", { name: "USDC/DAI farm" });
  if (!(await card.count())) {
    bad("USDC/DAI farm card not found");
    return;
  }
  // Tab to the USDC/DAI card's "stake" toggle (a card with a stake opens in Unstake mode).
  let onToggle = false;
  for (let n = 0; n < 250 && !onToggle; n++) {
    await page.keyboard.press("Tab");
    onToggle = await page.evaluate(() => {
      const el = document.activeElement;
      return !!el?.closest('[aria-label="USDC/DAI farm"]') && el.textContent?.trim() === "stake";
    });
  }
  if (!onToggle) return bad("USDC/DAI farm's stake toggle not reachable by Tab");
  await page.keyboard.press("Enter");
  ok("selected Stake mode with Enter");
  if (!(await tabTo(page, /^LP to stake/, { max: 5, label: "LP to stake field" }))) return;
  await page.keyboard.type("0.000001");
  ok("typed an LP amount in the USDC/DAI card");
  await card.getByRole("button", { name: /^(Approve LP for the farm|Stake)$/ }).waitFor();
  for (let step = 0; step < 3; step++) {
    const btn = await tabTo(page, /^(Approve LP for the farm|Stake)$/, {
      max: 10,
      label: "Approve / Stake",
    });
    if (!btn) return;
    await page.keyboard.press("Enter");
    if (btn.name === "Stake") {
      await page
        .waitForFunction(
          () => /Stake confirmed/i.test(/** @type {any} */ (window).__heard?.join(" ") ?? ""),
          undefined,
          { timeout: 30_000 },
        )
        .catch(() => undefined);
      const live = await heard(page);
      if (/Stake confirmed/.test(live)) ok(`staked; heard: ${live.slice(-90)}`);
      else bad(`stake result not announced (heard: ${live.slice(-160)})`);
      return;
    }
    await page.waitForTimeout(2500);
    ok(`"${btn.name}" with Enter`);
    await page.keyboard.press("Shift+Tab");
  }
  bad("stake never reached its final step");
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(injectWallet, { rpc: LOCAL_RPC, account: DEV_ACCOUNT });
  await mintTokens(["USDC", "USDT", "DAI"]);
  const page = await ctx.newPage();
  await connectTestWallet(page, BASE);
  for (const flow of [swapFlow, escapeReleases, addLiquidityFlow, stakeFlow]) {
    try {
      await flow(page);
    } catch (e) {
      bad(`${flow.name} threw: ${String(e).split("\n")[0]}`);
    }
  }
  await browser.close();
  console.log(`\n${problems.length} problem(s)`);
  if (problems.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
