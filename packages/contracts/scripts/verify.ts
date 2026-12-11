/**
 * Verifies every contract of a deployment on the chain's explorer.
 *
 *   pnpm contracts verify:<chain>
 *
 * Tolerates "already verified", and keeps going past individual failures (listed at the end).
 * Keys: see .env.example. ETHERSCAN_API_KEY (Etherscan V2) for everything except Avalanche Fuji,
 * which verifies through Routescan/SnowTrace (configured in hardhat.config.ts).
 */
import hre from "hardhat";
import { parseArgs } from "./lib/args";
import { DEFAULT_DEPLOYMENTS_DIR, readDeployment } from "./lib/deploymentFile";

interface Target {
  label: string;
  address: string;
  contract: string;
  args: unknown[];
}

async function main() {
  const args = parseArgs();
  const chainId = Number((await hre.ethers.provider.getNetwork()).chainId);
  const d = readDeployment(args.get("out") ?? DEFAULT_DEPLOYMENTS_DIR, chainId);
  const weth = d.tokens.find((t) => t.role === "wrappedNative");
  const aeth = d.tokens.find((t) => t.role === "reward");
  if (!weth || !aeth) throw new Error("deployment is missing WNATIVE or AETH");

  const targets: Target[] = [
    {
      label: weth.symbol,
      address: d.contracts.weth,
      contract: "contracts/periphery/WETH9.sol:WETH9",
      args: [weth.name, weth.symbol],
    },
    {
      label: "AetherFactory",
      address: d.contracts.factory,
      contract: "contracts/core/AetherFactory.sol:AetherFactory",
      args: [d.params.feeToSetter],
    },
    {
      label: "AetherRouter02",
      address: d.contracts.router,
      contract: "contracts/periphery/AetherRouter02.sol:AetherRouter02",
      args: [d.contracts.factory, d.contracts.weth],
    },
    ...d.tokens
      .filter((t) => t.role !== "wrappedNative")
      .map((t) => ({
        label: t.symbol,
        address: t.address,
        contract: "contracts/tokens/TestToken.sol:TestToken",
        args: [t.name, t.symbol, t.decimals],
      })),
    {
      label: "MasterFarm",
      address: d.contracts.farm,
      contract: "contracts/farm/MasterFarm.sol:MasterFarm",
      args: [aeth.address, d.params.rewardPerBlock, d.params.farmStartBlock],
    },
    // Pairs come from CREATE2 with no constructor args; explorers often auto-match them anyway.
    ...d.pairs.map((p) => ({
      label: `pair ${p.label}`,
      address: p.address,
      contract: "contracts/core/AetherPair.sol:AetherPair",
      args: [],
    })),
  ];

  console.log(`Verifying ${targets.length} contracts on ${d.name} (chain ${chainId})`);
  const failures: string[] = [];
  for (const t of targets) {
    try {
      await hre.run("verify:verify", {
        address: t.address,
        constructorArguments: t.args,
        contract: t.contract,
      });
      console.log(`  ✓ ${t.label}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/already verified/i.test(msg)) {
        console.log(`  ✓ ${t.label} (already verified)`);
      } else {
        console.log(`  ✖ ${t.label}: ${msg.split("\n")[0]}`);
        failures.push(t.label);
      }
    }
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} contract(s) failed to verify: ${failures.join(", ")}`);
  }
}

main().catch((err: unknown) => {
  console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
