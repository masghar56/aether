// @ts-check
/**
 * Measures how long a swap quote takes in a real browser, and where the time goes: every
 * JSON-RPC request the page sends between typing an amount and "Minimum received" appearing,
 * with its methods, batch size and duration.
 *
 *   node apps/web/scripts/quote-timing.mjs [--base http://localhost:5173] [--amount 1000] [--runs 5]
 *
 * Runs against whatever chain the app opens on (local with `pnpm dev:local`; a public chain on
 * a production build). No wallet is connected: quoting needs none.
 */
import { chromium } from "playwright";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? (args[i + 1] ?? d) : d;
};
const BASE = opt("base", "http://localhost:5173");
const RUNS = Number(opt("runs", "5"));
const AMOUNT = Number(opt("amount", "1000"));
const verbose = args.includes("--verbose");

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  /** @type {{ t0: number, t1?: number, methods: string[] }[]} */
  let log = [];
  /** @type {Map<import("playwright").Request, { t0: number, methods: string[] }>} */
  const open = new Map();
  page.on("request", (req) => {
    if (req.method() !== "POST") return;
    let body;
    try {
      body = JSON.parse(req.postData() ?? "");
    } catch {
      return;
    }
    const calls = Array.isArray(body) ? body : [body];
    if (!calls.every((c) => c && typeof c.method === "string")) return;
    open.set(req, { t0: Date.now(), methods: calls.map((c) => c.method) });
  });
  page.on("requestfinished", (req) => {
    const r = open.get(req);
    if (r) log.push({ ...r, t1: Date.now() });
  });

  await page.goto(`${BASE}/swap`);
  await page.waitForTimeout(2500); // initial reads settle
  const times = [];
  for (let run = 0; run < RUNS; run++) {
    const input = page.getByLabel("You pay");
    await input.fill("");
    await page.waitForTimeout(600);
    log = [];
    const amount = String(AMOUNT + run * 7); // a new amount each run: no cache hit
    // Timed in the page: from the input event to the details rendering (a MutationObserver
    // sees "Minimum received" inserted), so Playwright's own polling doesn't count.
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.__quote = new Promise((resolve) => {
        const field = document.querySelector("input");
        field?.addEventListener("input", () => (w.__t0 = performance.now()), { once: true });
        const mo = new MutationObserver(() => {
          if (w.__t0 !== undefined && document.body.textContent?.includes("Minimum received")) {
            mo.disconnect();
            resolve(performance.now() - w.__t0);
          }
        });
        mo.observe(document.body, { subtree: true, childList: true, characterData: true });
      });
    });
    const t0 = Date.now();
    await input.fill(amount);
    const ms = Math.round(await page.evaluate(() => /** @type {any} */ (window).__quote));
    times.push(ms);
    const reqs = log.filter((r) => r.t0 >= t0);
    console.log(
      `run ${run + 1}: ${ms} ms, ${reqs.length} RPC requests, ${reqs.reduce((a, r) => a + r.methods.length, 0)} calls`,
    );
    if (verbose || run === 0)
      for (const r of reqs)
        console.log(
          `   +${String(r.t0 - t0).padStart(5)} ms  ${String((r.t1 ?? r.t0) - r.t0).padStart(5)} ms  [${r.methods.length}] ${[...new Set(r.methods)].join(",")}`,
        );
  }
  const sorted = [...times].sort((a, b) => a - b);
  console.log(
    `\nmedian ${sorted[Math.floor(sorted.length / 2)]} ms (min ${sorted[0]}, max ${sorted[sorted.length - 1]}); includes the 250 ms input debounce`,
  );
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
