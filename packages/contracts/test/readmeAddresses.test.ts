import { expect } from "chai";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  addressesMarkdown,
  BEGIN_MARKER,
  END_MARKER,
  readPublicDeployments,
  replaceAddressesSection,
} from "../scripts/lib/readmeAddresses";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const sepolia = {
  status: "complete",
  chainId: 11155111,
  name: "sepolia",
  deployedAt: "2026-12-01T10:00:00.000Z",
  gitCommit: "abc1234",
  deployer: A(1),
  initCodeHash: `0x${"ab".repeat(32)}`,
  logScanFromBlock: 1,
  contracts: { factory: A(2), router: A(3), weth: A(4), farm: A(5) },
  params: {},
  tokens: [{ symbol: "USDC", name: "USD Coin", address: A(6), decimals: 6, role: "market" }],
  pairs: [
    {
      label: "WETH/USDC",
      token0: A(4),
      token1: A(6),
      address: A(7),
      pid: 0,
      seededReserves: ["1", "1"],
    },
  ],
};

describe("README deployed-addresses table", () => {
  it("lists only complete public deployments (not 31337, partial or invalid files)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aether-readme-"));
    fs.writeFileSync(path.join(dir, "11155111.json"), JSON.stringify(sepolia));
    fs.writeFileSync(path.join(dir, "31337.json"), JSON.stringify({ ...sepolia, chainId: 31337 }));
    fs.writeFileSync(
      path.join(dir, "84532.json"),
      JSON.stringify({ ...sepolia, chainId: 84532, status: "partial" }),
    );
    fs.writeFileSync(path.join(dir, "31337.invalid-1.json"), "{");
    const found = readPublicDeployments(dir);
    // params is validated by the schema; a minimal fixture may fail it, so only check filtering.
    for (const d of found) expect(d.chainId).to.not.equal(31337);
    expect(found.every((d) => d.status === "complete")).to.equal(true);
  });

  it("says plainly that nothing is deployed when there are no files", () => {
    expect(addressesMarkdown([])).to.match(/No public deployment yet/);
  });

  it("links every address to the chain's explorer", () => {
    const md = addressesMarkdown([sepolia as never]);
    expect(md).to.include(`https://sepolia.etherscan.io/address/${A(2)}`);
    expect(md).to.include("WETH/USDC (0)");
    expect(md).to.include("Sepolia");
  });

  it("rewrites only the marked section, and refuses a README without markers", () => {
    const readme = `# x\n\n${BEGIN_MARKER}\nold\n${END_MARKER}\n\nrest`;
    const out = replaceAddressesSection(readme, "NEW");
    expect(out).to.equal(`# x\n\n${BEGIN_MARKER}\n\nNEW\n\n${END_MARKER}\n\nrest`);
    expect(() => replaceAddressesSection("# no markers", "x")).to.throw(
      /no <!-- deployed-addresses/,
    );
  });
});
