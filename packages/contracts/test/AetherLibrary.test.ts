import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deployPeriphery, E18, FAR_DEADLINE } from "./fixtures";

describe("AetherLibrary", () => {
  async function withPairAB() {
    const f = await deployPeriphery();
    const [a, b] = [await f.tokenA.getAddress(), await f.tokenB.getAddress()];
    await f.router.addLiquidity(
      a,
      b,
      1_000n * E18,
      2_000n * E18,
      0,
      0,
      f.deployer.address,
      FAR_DEADLINE,
    );
    return { ...f, a, b };
  }

  it("pairFor (factory lookup) matches pairForCreate2 (INIT_CODE_PAIR_HASH) for a real pair", async () => {
    const { factory, lib, a, b } = await loadFixture(withPairAB);
    const factoryAddress = await factory.getAddress();
    const hash = await factory.INIT_CODE_PAIR_HASH();

    const viaFactory = await lib.pairFor(factoryAddress, a, b);
    expect(viaFactory).to.not.equal(ethers.ZeroAddress);
    expect(viaFactory).to.equal(await factory.getPair(a, b));
    expect(await lib.pairForCreate2(factoryAddress, a, b, hash)).to.equal(viaFactory);
    // Order-independent.
    expect(await lib.pairFor(factoryAddress, b, a)).to.equal(viaFactory);
    expect(await lib.pairForCreate2(factoryAddress, b, a, hash)).to.equal(viaFactory);
  });

  it("pairFor reverts with PairNotFound for a pair that doesn't exist", async () => {
    const { factory, lib, tokenA, tokenC } = await loadFixture(withPairAB);
    await expect(
      lib.pairFor(await factory.getAddress(), await tokenA.getAddress(), await tokenC.getAddress()),
    ).to.be.revertedWithCustomError(lib, "AetherLibrary__PairNotFound");
  });

  it("sortTokens rejects identical and zero addresses", async () => {
    const { lib, a } = await loadFixture(withPairAB);
    await expect(lib.sortTokens(a, a)).to.be.revertedWithCustomError(
      lib,
      "AetherLibrary__IdenticalAddresses",
    );
    await expect(lib.sortTokens(a, ethers.ZeroAddress)).to.be.revertedWithCustomError(
      lib,
      "AetherLibrary__ZeroAddress",
    );
  });

  it("getReserves returns reserves in the caller's token order", async () => {
    const { factory, lib, a, b } = await loadFixture(withPairAB);
    const f = await factory.getAddress();
    expect(await lib.getReserves(f, a, b)).to.deep.equal([1_000n * E18, 2_000n * E18]);
    expect(await lib.getReserves(f, b, a)).to.deep.equal([2_000n * E18, 1_000n * E18]);
  });
});
