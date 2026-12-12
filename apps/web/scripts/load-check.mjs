// @ts-check
/**
 * First-load check on a PRODUCTION build (`pnpm web build && pnpm web exec vite preview`):
 * which JS a page downloads before it's usable, how big it is, and whether any frame is empty.
 * Throttled like a phone on a mid 4G connection (CDP: 9 Mbit/s down, 60 ms RTT, 4× CPU).
 *
 *   node apps/web/scripts/load-check.mjs [--base http://localhost:4173] [--routes swap,pools,analytics]
 */
import { chromium } from "playwright";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? (args[i + 1] ?? d) : d;
};
const BASE = opt("base", "http://localhost:4173");
const ROUTES = opt("routes", "swap,pools,farms,portfolio,analytics").split(",");
const H1 = {
  swap: "Swap",
  pools: "Pools",
  farms: "Farms",
  portfolio: "Portfolio",
  analytics: "Analytics",
  faucet: "Faucet",
  liquidity: "Liquidity",
};

async function main() {
  const browser = await chromium.launch();
  for (const route of ROUTES) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 60,
      downloadThroughput: (9 * 1024 * 1024) / 8,
      uploadThroughput: (3 * 1024 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    /** @type {Map<string, number>} */
    const js = new Map();
    cdp.on("Network.loadingFinished", (e) => js.set(e.requestId, e.encodedDataLength));
    /** @type {Map<string, string>} */
    const urls = new Map();
    cdp.on("Network.responseReceived", (e) => {
      if (e.response.mimeType.includes("javascript")) urls.set(e.requestId, e.response.url);
    });
    // Samples whether #root has painted content, every animation frame from navigation start.
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      w.__frames = [];
      const tick = () => {
        const root = document.getElementById("root");
        w.__frames.push({ t: performance.now(), filled: !!root && root.children.length > 0 });
        if (w.__frames.length < 4000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const t0 = Date.now();
    await page.goto(`${BASE}/${route}`);
    await page
      .getByRole("heading", { level: 1, name: H1[route] ?? route })
      .waitFor({ timeout: 60_000 });
    const usable = Date.now() - t0;
    const frames = await page.evaluate(() => /** @type {any} */ (window).__frames);
    const firstFilled = frames.find((f) => f.filled);
    const emptyAfterFirst = frames.filter((f) => firstFilled && f.t > firstFilled.t && !f.filled);
    let total = 0;
    for (const [id] of urls) total += js.get(id) ?? 0;
    if (args.includes("--files"))
      [...urls]
        .map(([id, url]) => [url.split("/").pop(), js.get(id) ?? 0])
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 15)
        .forEach(([f, n]) =>
          console.log(`    ${String(Math.round(Number(n) / 1024)).padStart(5)} kB  ${f}`),
        );
    console.log(
      `/${route.padEnd(10)} JS before usable: ${(total / 1024).toFixed(0).padStart(4)} kB transferred (${urls.size} files); ` +
        `frame painted at ${Math.round(firstFilled?.t ?? -1)} ms; page usable at ${usable} ms; ` +
        `empty frames after first paint: ${emptyAfterFirst.length}`,
    );
    await context.close();
  }
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
