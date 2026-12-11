import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { deploySeededPair, E18 } from "./fixtures";
import { lpDomain, signPermit } from "./utils";

/** The LP token surface (AetherERC20), exercised through a real seeded pair. */
describe("AetherERC20 (LP token)", () => {
  describe("ERC20", () => {
    it("has the expected metadata", async () => {
      const { pair } = await loadFixture(deploySeededPair);
      expect(await pair.name()).to.equal("Aether LP");
      expect(await pair.symbol()).to.equal("AETH-LP");
      expect(await pair.decimals()).to.equal(18n);
    });

    it("transfer moves balance and emits Transfer", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const before = await pair.balanceOf(deployer.address);
      await expect(pair.transfer(bob.address, E18))
        .to.emit(pair, "Transfer")
        .withArgs(deployer.address, bob.address, E18);
      expect(await pair.balanceOf(deployer.address)).to.equal(before - E18);
      expect(await pair.balanceOf(bob.address)).to.equal(E18);
    });

    it("transfer of more than the balance reverts; zero and self transfers are fine", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const bal = await pair.balanceOf(deployer.address);
      await expect(pair.transfer(bob.address, bal + 1n)).to.be.revertedWithCustomError(
        pair,
        "AetherERC20__InsufficientBalance",
      );
      await expect(pair.connect(bob).transfer(deployer.address, 1n)).to.be.revertedWithCustomError(
        pair,
        "AetherERC20__InsufficientBalance",
      );
      await pair.transfer(bob.address, 0n);
      await pair.transfer(deployer.address, bal); // to self
      expect(await pair.balanceOf(deployer.address)).to.equal(bal);
    });

    it("approve sets allowance (overwriting) and emits Approval", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      await expect(pair.approve(bob.address, 5n))
        .to.emit(pair, "Approval")
        .withArgs(deployer.address, bob.address, 5n);
      expect(await pair.allowance(deployer.address, bob.address)).to.equal(5n);
      await pair.approve(bob.address, 2n);
      expect(await pair.allowance(deployer.address, bob.address)).to.equal(2n);
    });

    it("transferFrom spends allowance; exceeding it reverts", async () => {
      const { pair, deployer, bob, other } = await loadFixture(deploySeededPair);
      await pair.approve(bob.address, 10n * E18);
      await pair.connect(bob).transferFrom(deployer.address, other.address, 4n * E18);
      expect(await pair.allowance(deployer.address, bob.address)).to.equal(6n * E18);
      expect(await pair.balanceOf(other.address)).to.equal(4n * E18);

      await expect(
        pair.connect(bob).transferFrom(deployer.address, other.address, 6n * E18 + 1n),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__InsufficientAllowance");
      // No allowance at all.
      await expect(
        pair.connect(other).transferFrom(deployer.address, other.address, 1n),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__InsufficientAllowance");
    });

    it("an infinite (max) allowance is never decremented", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      await pair.approve(bob.address, ethers.MaxUint256);
      await pair.connect(bob).transferFrom(deployer.address, bob.address, 3n * E18);
      expect(await pair.allowance(deployer.address, bob.address)).to.equal(ethers.MaxUint256);
    });

    it("transferFrom with enough allowance but too little balance reverts", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const bal = await pair.balanceOf(deployer.address);
      await pair.approve(bob.address, ethers.MaxUint256);
      await expect(
        pair.connect(bob).transferFrom(deployer.address, bob.address, bal + 1n),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__InsufficientBalance");
    });
  });

  describe("EIP-2612 permit", () => {
    it("DOMAIN_SEPARATOR and PERMIT_TYPEHASH match off-chain computations", async () => {
      const { pair } = await loadFixture(deploySeededPair);
      expect(await pair.DOMAIN_SEPARATOR()).to.equal(
        ethers.TypedDataEncoder.hashDomain(await lpDomain(pair)),
      );
      expect(await pair.PERMIT_TYPEHASH()).to.equal(
        ethers.id(
          "Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)",
        ),
      );
    });

    it("a valid signature sets the allowance and bumps the nonce", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const deadline = BigInt(await time.latest()) + 3600n;
      const value = 123n * E18;
      const sig = await signPermit(pair, {
        owner: deployer,
        spender: bob.address,
        value,
        nonce: 0n,
        deadline,
      });
      // Anyone can submit it.
      await expect(
        pair
          .connect(bob)
          .permit(deployer.address, bob.address, value, deadline, sig.v, sig.r, sig.s),
      )
        .to.emit(pair, "Approval")
        .withArgs(deployer.address, bob.address, value);
      expect(await pair.allowance(deployer.address, bob.address)).to.equal(value);
      expect(await pair.nonces(deployer.address)).to.equal(1n);
    });

    it("rejects a signature from the wrong signer", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const deadline = BigInt(await time.latest()) + 3600n;
      const sig = await signPermit(
        pair,
        { owner: deployer, spender: bob.address, value: 1n, nonce: 0n, deadline },
        bob, // signs on deployer's behalf
      );
      await expect(
        pair.permit(deployer.address, bob.address, 1n, deadline, sig.v, sig.r, sig.s),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__InvalidSignature");
    });

    it("rejects a signature over the wrong nonce", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const deadline = BigInt(await time.latest()) + 3600n;
      const sig = await signPermit(pair, {
        owner: deployer,
        spender: bob.address,
        value: 1n,
        nonce: 1n, // current nonce is 0
        deadline,
      });
      await expect(
        pair.permit(deployer.address, bob.address, 1n, deadline, sig.v, sig.r, sig.s),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__InvalidSignature");
    });

    it("rejects an expired permit", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const deadline = BigInt(await time.latest()) - 1n;
      const sig = await signPermit(pair, {
        owner: deployer,
        spender: bob.address,
        value: 1n,
        nonce: 0n,
        deadline,
      });
      await expect(
        pair.permit(deployer.address, bob.address, 1n, deadline, sig.v, sig.r, sig.s),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__PermitExpired");
    });

    it("rejects a replayed signature", async () => {
      const { pair, deployer, bob } = await loadFixture(deploySeededPair);
      const deadline = BigInt(await time.latest()) + 3600n;
      const sig = await signPermit(pair, {
        owner: deployer,
        spender: bob.address,
        value: 1n,
        nonce: 0n,
        deadline,
      });
      await pair.permit(deployer.address, bob.address, 1n, deadline, sig.v, sig.r, sig.s);
      await expect(
        pair.permit(deployer.address, bob.address, 1n, deadline, sig.v, sig.r, sig.s),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__InvalidSignature");
    });

    it("rejects a malformed signature (ecrecover returns address(0))", async () => {
      const { pair, bob } = await loadFixture(deploySeededPair);
      const deadline = BigInt(await time.latest()) + 3600n;
      // owner = address(0) with garbage v/r/s: ecrecover yields 0, which must never match.
      await expect(
        pair.permit(
          ethers.ZeroAddress,
          bob.address,
          1n,
          deadline,
          0,
          ethers.ZeroHash,
          ethers.ZeroHash,
        ),
      ).to.be.revertedWithCustomError(pair, "AetherERC20__InvalidSignature");
    });

    it("a signature for one pair can't be used on another (domain is per-pair)", async () => {
      const { pair, factory, tokenA, tokenC, deployer, bob } = await loadFixture(deploySeededPair);
      await factory.createPair(await tokenA.getAddress(), await tokenC.getAddress());
      const other = await ethers.getContractAt(
        "AetherPair",
        await factory.getPair(await tokenA.getAddress(), await tokenC.getAddress()),
      );
      const deadline = BigInt(await time.latest()) + 3600n;
      const sig = await signPermit(pair, {
        owner: deployer,
        spender: bob.address,
        value: 1n,
        nonce: 0n,
        deadline,
      });
      await expect(
        other.permit(deployer.address, bob.address, 1n, deadline, sig.v, sig.r, sig.s),
      ).to.be.revertedWithCustomError(other, "AetherERC20__InvalidSignature");
    });
  });
});
