// @ts-check
/**
 * Checks the motion modes in a real browser (Chromium via Playwright) against the local stack
 * (`pnpm dev:local` running):
 *  - full motion: the starfield canvas exists and actually changes between frames;
 *  - prefers-reduced-motion: no canvas, static gradient, no running animations at all;
 *  - "Reduce effects" (persisted setting): no canvas, no ambient loops, html[data-motion=functional];
 *  - frame timing: requestAnimationFrame intervals over 4 s per page with everything on.
 *
 *   node apps/web/scripts/motion-check.mjs [--base http://localhost:5173]
 *
 * Headless Chromium renders on the CPU, so frame times here are a pessimistic proxy for a
 * laptop GPU, not a substitute for one.
 */
import { chromium } from "playwright";

const args = process.argv.slice(2);
const i = args.indexOf("--base");
const BASE = i >= 0 ? args[i + 1] : "http://localhost:5173";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

/** Running animations (CSS + WAAPI), with what they animate. */
const runningAnimations = () =>
  document
    .getAnimations()
    .filter((a) => a.playState === "running")
    .map((a) => {
      const t = /** @type {KeyframeEffect} */ (a.effect)?.target;
      return `${a.constructor.name}:${a.animationName ?? ""}:${t instanceof Element ? t.className.toString().slice(0, 40) : ""}`;
    });

/** rAF frame intervals for `ms`. */
const frameTimes = (ms) =>
  new Promise((resolve) => {
    const out = [];
    let last = performance.now();
    const end = last + ms;
    const tick = (now) => {
      out.push(now - last);
      last = now;
      if (now < end) requestAnimationFrame(tick);
      else resolve(out);
    };
    requestAnimationFrame(tick);
  });

const canvasHash = () => {
  const c = document.querySelector("canvas[data-testid=starfield]");
  if (!(c instanceof HTMLCanvasElement)) return null;
  const d = c.getContext("2d")?.getImageData(0, 0, c.width, c.height).data;
  let h = 0;
  for (let k = 0; k < (d?.length ?? 0); k += 97) h = (h * 31 + (d?.[k] ?? 0)) | 0;
  return h;
};

async function main() {
  const browser = await chromium.launch();

  // ── full motion ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/swap`);
    await page.waitForTimeout(1500);
    const h1 = await page.evaluate(canvasHash);
    await page.waitForTimeout(600);
    const h2 = await page.evaluate(canvasHash);
    check("full: starfield canvas present", h1 !== null);
    check("full: starfield is animating", h1 !== null && h1 !== h2);
    const motion = await page.evaluate(() => document.documentElement.dataset.motion);
    check("full: html[data-motion=full]", motion === "full", motion);
    const anims = await page.evaluate(runningAnimations);
    check(
      "full: aurora loops running",
      anims.some((a) => a.includes("aurora")),
      `${anims.length} running`,
    );

    for (const route of ["/swap", "/analytics", "/farms", "/portfolio"]) {
      await page.goto(`${BASE}${route}`);
      await page.waitForTimeout(2500);
      // Move the pointer for parallax while measuring.
      const move = (async () => {
        for (let k = 0; k < 40; k++) await page.mouse.move(200 + k * 25, 200 + k * 10);
      })();
      const times = /** @type {number[]} */ (await page.evaluate(frameTimes, 4000));
      await move;
      const sorted = [...times].sort((a, b) => a - b);
      const p = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
      const fps = (times.length / times.reduce((a, b) => a + b, 0)) * 1000;
      const long = times.filter((t) => t > 25).length;
      console.log(
        `      frames ${route}: ${fps.toFixed(1)} fps, median ${p(0.5).toFixed(1)} ms, p95 ${p(0.95).toFixed(1)} ms, >25ms: ${long}/${times.length}`,
      );
    }
    await ctx.close();
  }

  // ── prefers-reduced-motion ──
  {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/swap`);
    await page.waitForTimeout(1500);
    const canvas = await page.locator("canvas").count();
    const fallback = await page.getByTestId("ambient-static").count();
    const motion = await page.evaluate(() => document.documentElement.dataset.motion);
    check("reduced: no canvas", canvas === 0);
    check("reduced: static gradient fallback", fallback === 1);
    check("reduced: html[data-motion=none]", motion === "none", motion);
    // Navigate (route enter + tab indicator) then look for anything still moving.
    await page.getByRole("link", { name: "Pools" }).first().click();
    await page.waitForTimeout(800);
    const anims = await page.evaluate(runningAnimations);
    check("reduced: no running animations", anims.length === 0, anims.join(", "));
    await ctx.close();
  }

  // ── Reduce effects (persisted setting) ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/swap`);
    await page
      .getByRole("button", { name: /^Settings/ })
      .first()
      .click();
    await page.getByRole("switch", { name: /reduce effects/i }).check();
    await page.keyboard.press("Escape");
    await page.reload(); // must survive a reload
    await page.waitForTimeout(1500);
    const canvas = await page.locator("canvas").count();
    const motion = await page.evaluate(() => document.documentElement.dataset.motion);
    const anims = await page.evaluate(runningAnimations);
    check("reduce effects: persisted across reload, no canvas", canvas === 0);
    check("reduce effects: html[data-motion=functional]", motion === "functional", motion);
    check(
      "reduce effects: no ambient loops (aurora/sheen)",
      !anims.some((a) => /aurora|sheen/.test(a)),
      anims.join(", ") || "none running",
    );
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
