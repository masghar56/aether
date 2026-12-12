// @ts-check
/**
 * `pnpm dev:local`: the whole local stack in one command, on any OS (Windows CMD included).
 *
 *   1. checks that port 8545 is free (and says what's there if it isn't)
 *   2. starts `hardhat node` on 127.0.0.1:8545 and waits until it answers eth_chainId
 *   3. deploys Aether to it (scripts/deploy.ts --yes)
 *   4. exports ABIs + the local deployment (export-abis --local)
 *   5. runs the Vite dev server in the foreground
 * Ctrl+C (or the dev server exiting) stops the node too.
 *
 * The hardhat node runs under lib/exit-with-parent.cjs, so it stops even if this process is
 * killed hard. Vite keeps the console's stdin (for its h/q shortcuts) and goes with the console.
 *
 * Plain Node, no shell: every child is spawned as `node <script>` (process.execPath), never via a
 * pnpm/npx shim or a shell, so kill() really stops it on Windows and there's no quoting to get wrong.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACTS = path.join(ROOT, "packages", "contracts");
const WEB = path.join(ROOT, "apps", "web");
const HOST = "127.0.0.1";
const PORT = 8545;
const RPC = `http://${HOST}:${PORT}`;
const EXIT_WITH_PARENT = path.join(ROOT, "scripts", "lib", "exit-with-parent.cjs");
const LOCAL_CHAIN_HEX = "0x7a69"; // 31337

/** @type {import("node:child_process").ChildProcess[]} */
const children = [];
let stopping = false;

const say = (/** @type {string} */ msg) => console.log(`\x1b[36m[dev:local]\x1b[0m ${msg}`);
const fail = (/** @type {string} */ msg) => {
  console.error(`\x1b[31m[dev:local] ✖ ${msg}\x1b[0m`);
  shutdown(1);
};

function shutdown(/** @type {number} */ code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) if (c.exitCode === null && !c.killed) c.kill();
  if (children.length > 0) say("stopped the hardhat node and dev server.");
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGHUP", () => shutdown(0)); // closing the console window on Windows

/** Resolves true if nothing is bound to HOST:PORT (we can listen there ourselves). */
function portFree() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => srv.close(() => resolve(true)));
    srv.listen(PORT, HOST);
  });
}

/** eth_chainId at RPC, or undefined if nothing JSON-RPC answers within a second. */
async function chainId() {
  try {
    const r = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: AbortSignal.timeout(1000),
    });
    const body = /** @type {{ result?: string }} */ (await r.json());
    return body.result;
  } catch {
    return undefined;
  }
}

/**
 * Runs `node <args>` in cwd. `inherit` streams the output; the promise settles on exit.
 * @param {string} label @param {string} cwd @param {string[]} args @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<void>}
 */
function runNode(label, cwd, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: "inherit" });
    children.push(child);
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${label} exited with code ${code}`)),
    );
  });
}

async function main() {
  // 1. Port check: report, never hang.
  if (!(await portFree())) {
    const id = await chainId();
    const what =
      id === LOCAL_CHAIN_HEX
        ? "a Hardhat/Anvil node (chain 31337) is already running there"
        : id
          ? `an RPC for chain ${parseInt(id, 16)} is running there`
          : "another program is using it";
    fail(
      `Port ${PORT} is in use: ${what}.\n` +
        `  Stop it and run \`pnpm dev:local\` again, or keep it and do the steps by hand:\n` +
        `    pnpm contracts deploy:local --yes && pnpm contracts export-abis --local && pnpm web dev`,
    );
    return;
  }

  // 2. Hardhat node (the node process itself, not a pnpm wrapper).
  const contractsRequire = createRequire(path.join(CONTRACTS, "package.json"));
  const hardhatCli = contractsRequire.resolve("hardhat/internal/cli/cli.js");
  say(`starting hardhat node on ${RPC}…`);
  // Through exit-with-parent: its stdin is our pipe, so the node dies with us even on a hard kill.
  const node = spawn(
    process.execPath,
    [EXIT_WITH_PARENT, hardhatCli, "node", "--hostname", HOST, "--port", String(PORT)],
    { cwd: CONTRACTS, stdio: ["pipe", "pipe", "pipe"] },
  );
  children.push(node);
  node.stdout?.resume(); // hardhat logs every RPC call: drained, not shown
  let nodeErr = "";
  node.stderr?.on("data", (/** @type {Buffer} */ d) => (nodeErr += d.toString()));
  node.on("exit", (code) => {
    if (!stopping) fail(`hardhat node exited (code ${code}).\n${nodeErr.trim()}`);
  });

  const deadline = Date.now() + 60_000;
  while ((await chainId()) !== LOCAL_CHAIN_HEX) {
    if (stopping) return;
    if (Date.now() > deadline) return fail("hardhat node didn't answer within 60 s.");
    await new Promise((r) => setTimeout(r, 250));
  }
  say("node is up.");

  // 3 + 4. Deploy, then export ABIs (same entry points as the package.json scripts).
  const tsNode = ["-r", "ts-node/register/transpile-only"];
  say("deploying Aether to the local node…");
  await runNode("deploy", CONTRACTS, [...tsNode, "scripts/deploy.ts", "--yes"], {
    ...process.env,
    HARDHAT_NETWORK: "localhost",
    LOCALHOST_RPC_URL: RPC,
  });
  // deploy.ts reports failure through process.exitCode, so a non-zero exit already threw above.
  say("exporting ABIs (incl. chain 31337)…");
  await runNode("export-abis", CONTRACTS, [...tsNode, "scripts/export-abis.ts", "--local"]);

  // 5. Vite in the foreground; when it exits, everything stops.
  const webRequire = createRequire(path.join(WEB, "package.json"));
  const vitePkgPath = webRequire.resolve("vite/package.json");
  const vitePkg = /** @type {{ bin: { vite: string } }} */ (webRequire(vitePkgPath));
  const viteBin = path.join(path.dirname(vitePkgPath), vitePkg.bin.vite);
  say("starting the web dev server. Ctrl+C stops everything.");
  say("MetaMask: network RPC http://127.0.0.1:8545, chain id 31337, symbol ETH (see README).");
  const vite = spawn(process.execPath, [viteBin], { cwd: WEB, stdio: "inherit" });
  children.push(vite);
  vite.on("exit", (code) => shutdown(code ?? 0));
}

main().catch((/** @type {unknown} */ err) =>
  fail(err instanceof Error ? err.message : String(err)),
);
