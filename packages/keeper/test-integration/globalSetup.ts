/**
 * Keeper integration environment: a fresh `hardhat node` on its own port, the real Aether deploy
 * (packages/contracts/scripts/deploy.ts) against it, and the test-only MockAggregatorV3 compiled
 * with solc 0.8.24. Torn down after the run. Port 8547 (web's integration tests use 8546).
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import "./providedContext";

const CONTRACTS_DIR = path.resolve(__dirname, "../../contracts");
const PORT = Number(process.env.AETHER_KEEPER_IT_PORT ?? 8547);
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

function run(args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: CONTRACTS_DIR, env });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${args.join(" ")} exited ${code}:\n${out}`)),
    );
  });
}

interface SolcOutput {
  errors?: { severity: string; formattedMessage: string }[];
  contracts: Record<
    string,
    Record<string, { abi: unknown; evm: { bytecode: { object: string } } }>
  >;
}

function compileMock(): { abi: string; bytecode: string } {
  // solc-js 0.8.24: the project pins Solidity to exactly this version.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- solc ships CommonJS only
  const solc = require("solc") as { compile(input: string): string; version(): string };
  if (!solc.version().startsWith("0.8.24")) throw new Error(`solc ${solc.version()} ≠ 0.8.24`);
  const file = "MockAggregatorV3.sol";
  const input = {
    language: "Solidity",
    sources: { [file]: { content: fs.readFileSync(path.join(__dirname, file), "utf8") } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input))) as SolcOutput;
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const c = out.contracts[file]?.MockAggregatorV3;
  if (!c) throw new Error("MockAggregatorV3 missing from solc output");
  return { abi: JSON.stringify(c.abi), bytecode: `0x${c.evm.bytecode.object}` };
}

export default async function setup(project: TestProject) {
  if (await rpcUp()) {
    throw new Error(
      `Port ${PORT} already has an RPC server. Stop it or set AETHER_KEEPER_IT_PORT to a free port.`,
    );
  }
  const mock = compileMock();
  const hardhatCli = require.resolve("hardhat/internal/cli/cli.js", { paths: [CONTRACTS_DIR] });
  // The node process itself (not a pnpm wrapper), so kill() really stops it on Windows.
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
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "aether-keeper-it-"));
  try {
    await run(
      ["-r", "ts-node/register/transpile-only", "scripts/deploy.ts", "--yes", "--out", outDir],
      { ...process.env, HARDHAT_NETWORK: "localhost", LOCALHOST_RPC_URL: RPC_URL },
    );
  } catch (e) {
    node.kill();
    throw e;
  }
  project.provide("deploymentJson", fs.readFileSync(path.join(outDir, "31337.json"), "utf8"));
  project.provide("rpcUrl", RPC_URL);
  project.provide("mockAbi", mock.abi);
  project.provide("mockBytecode", mock.bytecode);

  return () => {
    node.kill();
    fs.rmSync(outDir, { recursive: true, force: true });
  };
}
