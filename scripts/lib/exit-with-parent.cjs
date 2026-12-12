// @ts-check
/**
 * `node exit-with-parent.cjs <script> [args…]`: runs <script> in this process, and exits as soon
 * as stdin closes. The parent (dev-local.mjs) spawns us with a stdin pipe, so if it dies in any
 * way (Ctrl+C, closed window, task manager), the pipe closes and the child goes too. Windows has
 * no process groups for kill(), so this is what keeps a hardhat node from being orphaned on 8545.
 */
const path = require("node:path");

const script = process.argv[2];
if (!script) {
  console.error("usage: node exit-with-parent.cjs <script> [args…]");
  process.exit(2);
}
process.stdin.on("end", () => process.exit(0));
process.stdin.on("close", () => process.exit(0));
process.stdin.resume();
// The target sees itself as argv[1], as if it had been started directly.
process.argv = [
  process.argv[0] ?? process.execPath,
  path.resolve(script),
  ...process.argv.slice(3),
];
require(path.resolve(script));
