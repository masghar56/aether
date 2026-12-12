import { expect } from "chai";
import { at } from "./helpers";
import hre, { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { MULTICALL3_ADDRESS } from "../config/chains";
import { ensureLocalMulticall3 } from "../scripts/lib/deployAether";
import { deployMulticall3, E18 } from "./fixtures";

describe("Multicall3 (local stand-in)", () => {
  it("aggregate3: one call per path, a reverting path reported (not thrown) with allowFailure", async () => {
    const { multicall, router, a, b, c } = await loadFixture(deployMulticall3);
    const iface = router.interface;
    const calls = [
      [a, b], // pool exists
      [a, c], // no A/C pool: the router reverts
      [a, b, c], // two hops
    ].map((path) => ({
      target: router.target,
      allowFailure: true,
      callData: iface.encodeFunctionData("getAmountsOut", [E18, path]),
    }));
    const res = await multicall.aggregate3.staticCall(calls);
    expect(res.map((r) => r.success)).to.deep.equal([true, false, true]);
    const [out] = iface.decodeFunctionResult("getAmountsOut", at(res, 0).returnData);
    expect((out as bigint[])[1]).to.be.greaterThan(0n);
    // The revert data is passed through (viem decodes it).
    expect(at(res, 1).returnData).to.equal(
      iface.encodeErrorResult("AetherLibrary__PairNotFound", []),
    );
  });

  it("aggregate3 reverts with the failing index when a call doesn't allow failure", async () => {
    const { multicall, router, a, c } = await loadFixture(deployMulticall3);
    const callData = router.interface.encodeFunctionData("getAmountsOut", [E18, [a, c]]);
    await expect(multicall.aggregate3([{ target: router.target, allowFailure: false, callData }]))
      .to.be.revertedWithCustomError(multicall, "Multicall3__CallFailed")
      .withArgs(0);
  });

  it("view helpers return the block context and balances", async () => {
    const { multicall, deployer } = await loadFixture(deployMulticall3);
    const block = await ethers.provider.getBlock("latest");
    if (!block) throw new Error("no latest block");
    expect(await multicall.getBlockNumber()).to.equal(BigInt(block.number));
    expect(await multicall.getCurrentBlockTimestamp()).to.equal(BigInt(block.timestamp));
    expect(await multicall.getChainId()).to.equal(31337n);
    expect(await multicall.getEthBalance(deployer.address)).to.equal(
      await ethers.provider.getBalance(deployer.address),
    );
  });

  it("ensureLocalMulticall3 places it at the canonical address, idempotently", async () => {
    await ensureLocalMulticall3(hre);
    const code = await ethers.provider.getCode(MULTICALL3_ADDRESS);
    expect(code).to.not.equal("0x");
    await ensureLocalMulticall3(hre); // no-op
    expect(await ethers.provider.getCode(MULTICALL3_ADDRESS)).to.equal(code);
    const mc = await ethers.getContractAt("Multicall3", MULTICALL3_ADDRESS);
    expect(await mc.getChainId()).to.equal(31337n);
  });
});
