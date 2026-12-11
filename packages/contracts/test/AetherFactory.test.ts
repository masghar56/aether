import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { getSigners } from "./helpers";

/** Phase 1 scope: factory + pair deployment only. Liquidity/swap behaviour is covered in phase 3. */
describe("AetherFactory", () => {
  // Pairs don't call their tokens until mint/swap, so plain addresses are enough here.
  const TOKEN_A = "0x1000000000000000000000000000000000000000";
  const TOKEN_B = "0x2000000000000000000000000000000000000000";

  async function deployFactory() {
    const [deployer, other] = await getSigners(2);
    const factory = await ethers.deployContract("AetherFactory", [deployer.address]);
    await factory.waitForDeployment();
    return { factory, deployer, other };
  }

  function sortTokens(a: string, b: string): [string, string] {
    return BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  }

  function computePairAddress(factory: string, a: string, b: string, initCodeHash: string) {
    const [token0, token1] = sortTokens(a, b);
    const salt = ethers.solidityPackedKeccak256(["address", "address"], [token0, token1]);
    return ethers.getCreate2Address(factory, salt, initCodeHash);
  }

  it("sets feeToSetter and starts with the fee off and no pairs", async () => {
    const { factory, deployer } = await loadFixture(deployFactory);
    expect(await factory.feeToSetter()).to.equal(deployer.address);
    expect(await factory.feeTo()).to.equal(ethers.ZeroAddress);
    expect(await factory.allPairsLength()).to.equal(0n);
  });

  it("INIT_CODE_PAIR_HASH equals keccak256 of the AetherPair creation code", async () => {
    const { factory } = await loadFixture(deployFactory);
    const { bytecode } = await ethers.getContractFactory("AetherPair");
    expect(await factory.INIT_CODE_PAIR_HASH()).to.equal(ethers.keccak256(bytecode));
  });

  it("creates a pair at the CREATE2 address predicted off-chain", async () => {
    const { factory } = await loadFixture(deployFactory);
    const factoryAddress = await factory.getAddress();
    const expected = computePairAddress(
      factoryAddress,
      TOKEN_B, // deliberately unsorted
      TOKEN_A,
      await factory.INIT_CODE_PAIR_HASH(),
    );
    const [token0, token1] = sortTokens(TOKEN_A, TOKEN_B);

    await expect(factory.createPair(TOKEN_B, TOKEN_A))
      .to.emit(factory, "PairCreated")
      .withArgs(token0, token1, expected, 1n);

    expect(await factory.getPair(TOKEN_A, TOKEN_B)).to.equal(expected);
    expect(await factory.getPair(TOKEN_B, TOKEN_A)).to.equal(expected);
    expect(await factory.allPairs(0)).to.equal(expected);
    expect(await factory.allPairsLength()).to.equal(1n);

    const pair = await ethers.getContractAt("IAetherPair", expected);
    expect(await pair.factory()).to.equal(factoryAddress);
    expect(await pair.token0()).to.equal(token0);
    expect(await pair.token1()).to.equal(token1);
    expect(await pair.name()).to.equal("Aether LP");
    expect(await pair.symbol()).to.equal("AETH-LP");
    expect(await pair.decimals()).to.equal(18n);
    expect(await pair.totalSupply()).to.equal(0n);
    expect(await pair.MINIMUM_LIQUIDITY()).to.equal(1000n);
  });

  it("reverts on a duplicate pair, in either token order", async () => {
    const { factory } = await loadFixture(deployFactory);
    await factory.createPair(TOKEN_A, TOKEN_B);
    await expect(factory.createPair(TOKEN_A, TOKEN_B)).to.be.revertedWithCustomError(
      factory,
      "AetherFactory__PairExists",
    );
    await expect(factory.createPair(TOKEN_B, TOKEN_A)).to.be.revertedWithCustomError(
      factory,
      "AetherFactory__PairExists",
    );
  });

  it("reverts on identical addresses", async () => {
    const { factory } = await loadFixture(deployFactory);
    await expect(factory.createPair(TOKEN_A, TOKEN_A)).to.be.revertedWithCustomError(
      factory,
      "AetherFactory__IdenticalAddresses",
    );
  });

  it("reverts when either token is the zero address", async () => {
    const { factory } = await loadFixture(deployFactory);
    await expect(factory.createPair(ethers.ZeroAddress, TOKEN_A)).to.be.revertedWithCustomError(
      factory,
      "AetherFactory__ZeroAddress",
    );
    await expect(factory.createPair(TOKEN_A, ethers.ZeroAddress)).to.be.revertedWithCustomError(
      factory,
      "AetherFactory__ZeroAddress",
    );
  });

  it("feeToSetter can set feeTo and hand over the setter role", async () => {
    const { factory, deployer, other } = await loadFixture(deployFactory);
    await factory.setFeeTo(other.address);
    expect(await factory.feeTo()).to.equal(other.address);
    await factory.setFeeToSetter(other.address);
    expect(await factory.feeToSetter()).to.equal(other.address);
    // The old setter has lost the role; the new one has it.
    await expect(factory.setFeeTo(deployer.address)).to.be.revertedWithCustomError(
      factory,
      "AetherFactory__Forbidden",
    );
    await factory.connect(other).setFeeTo(ethers.ZeroAddress);
    expect(await factory.feeTo()).to.equal(ethers.ZeroAddress);
  });

  it("only feeToSetter can change feeTo / feeToSetter", async () => {
    const { factory, other } = await loadFixture(deployFactory);
    await expect(factory.connect(other).setFeeTo(other.address)).to.be.revertedWithCustomError(
      factory,
      "AetherFactory__Forbidden",
    );
    await expect(
      factory.connect(other).setFeeToSetter(other.address),
    ).to.be.revertedWithCustomError(factory, "AetherFactory__Forbidden");
  });
});

describe("AetherPair.initialize", () => {
  // Deploying the pair directly makes the deployer its `factory`, so we can call initialize
  // ourselves and check that a second call is rejected.
  async function deployPairDirectly() {
    const [deployer, other] = await getSigners(2);
    const pair = await ethers.deployContract("AetherPair");
    await pair.waitForDeployment();
    return { pair, deployer, other };
  }

  const T0 = "0x1000000000000000000000000000000000000000";
  const T1 = "0x2000000000000000000000000000000000000000";

  it("cannot be called twice", async () => {
    const { pair } = await loadFixture(deployPairDirectly);
    await pair.initialize(T0, T1);
    await expect(pair.initialize(T0, T1)).to.be.revertedWithCustomError(
      pair,
      "AetherPair__AlreadyInitialized",
    );
  });

  it("cannot be called by anyone but the factory", async () => {
    const { pair, other } = await loadFixture(deployPairDirectly);
    await expect(pair.connect(other).initialize(T0, T1)).to.be.revertedWithCustomError(
      pair,
      "AetherPair__Forbidden",
    );
  });

  it("a factory-created pair rejects re-initialization", async () => {
    const [deployer] = await getSigners(1);
    const factory = await ethers.deployContract("AetherFactory", [deployer.address]);
    await factory.createPair(T0, T1);
    const pair = await ethers.getContractAt("AetherPair", await factory.getPair(T0, T1));
    // The signer isn't the factory, so this fails on the caller check. The factory itself
    // never calls initialize twice; the test above covers the AlreadyInitialized path.
    await expect(pair.initialize(T0, T1)).to.be.revertedWithCustomError(
      pair,
      "AetherPair__Forbidden",
    );
  });
});
