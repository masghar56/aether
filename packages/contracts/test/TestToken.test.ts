import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { getSigners } from "./helpers";
import { REWARD_TOKEN, TEST_TOKENS } from "../config/tokens";

const COOLDOWN = 12n * 60n * 60n;

describe("TestToken", () => {
  async function deployTokens() {
    const [owner, alice, bob] = await getSigners(3);
    const usdc = await ethers.deployContract("TestToken", ["Aether Test USDC", "USDC", 6]);
    const wbtc = await ethers.deployContract("TestToken", ["Aether Test WBTC", "WBTC", 8]);
    const dai = await ethers.deployContract("TestToken", ["Aether Test DAI", "DAI", 18]);
    return { owner, alice, bob, usdc, wbtc, dai };
  }

  it("deploy config: 6 tokens, expected decimals, exactly one reward token (AETH)", () => {
    expect(TEST_TOKENS.map((t) => `${t.symbol}:${t.decimals}`)).to.deep.equal([
      "USDC:6",
      "USDT:6",
      "DAI:18",
      "WBTC:8",
      "LINK:18",
      "AETH:18",
    ]);
    expect(TEST_TOKENS.filter((t) => t.role === "reward")).to.have.length(1);
    expect(REWARD_TOKEN.symbol).to.equal("AETH");
  });

  for (const [key, decimals] of [
    ["usdc", 6n],
    ["wbtc", 8n],
    ["dai", 18n],
  ] as const) {
    it(`faucet mints 1000 whole tokens at ${decimals} decimals, with the right caps`, async () => {
      const f = await loadFixture(deployTokens);
      const token = f[key];
      const unit = 10n ** decimals;
      expect(await token.decimals()).to.equal(decimals);
      expect(await token.FAUCET_AMOUNT()).to.equal(1_000n * unit);
      expect(await token.MAX_SUPPLY()).to.equal(1_000_000_000n * unit);

      expect(await token.nextFaucetClaim(f.alice.address)).to.equal(0n);
      await expect(token.connect(f.alice).faucet()).to.changeTokenBalance(
        token,
        f.alice,
        1_000n * unit,
      );
    });
  }

  it("a second claim inside the window reverts with readyAt; nextFaucetClaim agrees; claims at readyAt", async () => {
    const { usdc, alice, bob } = await loadFixture(deployTokens);
    await usdc.connect(alice).faucet();
    const claimedAt = BigInt(await time.latest());
    const readyAt = claimedAt + COOLDOWN;

    expect(await usdc.lastFaucetClaim(alice.address)).to.equal(claimedAt);
    expect(await usdc.nextFaucetClaim(alice.address)).to.equal(readyAt);
    // Cooldowns are per address.
    expect(await usdc.nextFaucetClaim(bob.address)).to.equal(0n);

    await expect(usdc.connect(alice).faucet())
      .to.be.revertedWithCustomError(usdc, "TestToken__CooldownActive")
      .withArgs(readyAt);

    // One second early still reverts…
    await time.setNextBlockTimestamp(readyAt - 1n);
    await expect(usdc.connect(alice).faucet())
      .to.be.revertedWithCustomError(usdc, "TestToken__CooldownActive")
      .withArgs(readyAt);

    // …and exactly at readyAt it succeeds. nextFaucetClaim reports 0 once the window has passed.
    await time.setNextBlockTimestamp(readyAt);
    await expect(usdc.connect(alice).faucet()).to.changeTokenBalance(
      usdc,
      alice,
      1_000n * 10n ** 6n,
    );
    expect(await usdc.nextFaucetClaim(alice.address)).to.equal(readyAt + COOLDOWN);
    await time.increaseTo(readyAt + COOLDOWN);
    expect(await usdc.nextFaucetClaim(alice.address)).to.equal(0n);
  });

  it("the supply cap applies to both the faucet and owner mints", async () => {
    const { usdc, owner, alice } = await loadFixture(deployTokens);
    const max = await usdc.MAX_SUPPLY();
    const faucetAmount = await usdc.FAUCET_AMOUNT();

    // Leave one wei less than a faucet claim of headroom.
    await usdc.mint(owner.address, max - faucetAmount + 1n);
    await expect(usdc.connect(alice).faucet()).to.be.revertedWithCustomError(
      usdc,
      "TestToken__MaxSupplyExceeded",
    );
    await expect(usdc.mint(owner.address, faucetAmount)).to.be.revertedWithCustomError(
      usdc,
      "TestToken__MaxSupplyExceeded",
    );
    // Minting exactly up to the cap is fine.
    await usdc.mint(owner.address, faucetAmount - 1n);
    expect(await usdc.totalSupply()).to.equal(max);
  });

  it("mint is owner-only, and renouncing ownership disables it for good", async () => {
    const { usdc, owner, alice } = await loadFixture(deployTokens);
    await expect(usdc.connect(alice).mint(alice.address, 1n))
      .to.be.revertedWithCustomError(usdc, "OwnableUnauthorizedAccount")
      .withArgs(alice.address);
    await usdc.mint(alice.address, 5n);
    expect(await usdc.balanceOf(alice.address)).to.equal(5n);

    await usdc.renounceOwnership();
    expect(await usdc.owner()).to.equal(ethers.ZeroAddress);
    await expect(usdc.mint(owner.address, 1n)).to.be.revertedWithCustomError(
      usdc,
      "OwnableUnauthorizedAccount",
    );
    // The faucet keeps working without an owner.
    await usdc.connect(alice).faucet();
  });
});
