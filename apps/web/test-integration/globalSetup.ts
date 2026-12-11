/**
 * Integration test environment: a fresh `hardhat node` on its own port, with the real Aether
 * deployment run against it by the real deploy script (packages/contracts/scripts/deploy.ts).
 * Nothing is mocked on the chain side. Torn down after the run.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";
import "../src/test/integration/providedContext";

const CONTRACTS_DIR = fileURLToPath(new URL("../../../packages/contracts/", import.meta.url));
const PORT = Number(process.env.AETHER_IT_PORT ?? 8546);
const RPC_URL = `http://127.0.0.1:${PORT}`;

async function rpcUp(): Promise<boolean> {
  try {
    const r = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: AbortSignal.timeout(1000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: CONTRACTS_DIR, env });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${args.join(" ")} exited ${code}:\n${out}`)),
    );
  });
}

export default async function setup(project: TestProject) {
  if (await rpcUp()) {
    throw new Error(
      `Port ${PORT} already has an RPC server. Stop it or set AETHER_IT_PORT to a free port.`,
    );
  }
  const require = createRequire(path.join(CONTRACTS_DIR, "package.json"));
  const hardhatCli = require.resolve("hardhat/internal/cli/cli.js");

  // Spawn the node process itself (not a pnpm wrapper), so kill() really stops it on Windows.
  const node: ChildProcess = spawn(
    process.execPath,
    [hardhatCli, "node", "--hostname", "127.0.0.1", "--port", String(PORT)],
    { cwd: CONTRACTS_DIR, stdio: "ignore" },
  );
  const deadline = Date.now() + 60_000;
  while (!(await rpcUp())) {
    if (Date.now() > deadline) {
      node.kill();
      throw new Error("hardhat node didn't start within 60 s");
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "aether-it-"));
  try {
    await run(
      process.execPath,
      ["-r", "ts-node/register/transpile-only", "scripts/deploy.ts", "--yes", "--out", outDir],
      { ...process.env, HARDHAT_NETWORK: "localhost", LOCALHOST_RPC_URL: RPC_URL },
    );
  } catch (e) {
    node.kill();
    throw e;
  }
  project.provide("deploymentJson", fs.readFileSync(path.join(outDir, "31337.json"), "utf8"));
  project.provide("rpcUrl", RPC_URL);

  return () => {
    node.kill();
    fs.rmSync(outDir, { recursive: true, force: true });
  };
}
