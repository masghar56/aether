import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { getSigners } from "./helpers";
import { sqrt } from "./utils";

describe("Math / TransferHelper", () => {
  async function deploy() {
    const [user, other] = await getSigners(2);
    const h = await ethers.deployContract("LibrariesHarness");
    const falseToken = await ethers.deployContract("ReturnsFalseToken");
    const noReturn = await ethers.deployContract("NoReturnToken");
    const std = await ethers.deployContract("MockERC20", ["Std", "STD", 18]);
    const hAddr = await h.getAddress();
    await noReturn.mint(hAddr, 100n);
    await std.mint(hAddr, 100n);
    return { h, hAddr, falseToken, noReturn, std, user, other };
  }

  describe("Math", () => {
    it("sqrt is floor(sqrt(y)), including 0..3 and large values", async () => {
      const { h } = await loadFixture(deploy);
      const cases = [
        0n,
        1n,
        2n,
        3n,
        4n,
        15n,
        16n,
        17n,
        10n ** 36n,
        2n ** 224n - 1n,
        2n ** 256n - 1n,
      ];
      for (const y of cases) expect(await h.sqrt(y), `sqrt(${y})`).to.equal(sqrt(y));
    });

    it("min", async () => {
      const { h } = await loadFixture(deploy);
      expect(await h.min(3, 7)).to.equal(3n);
      expect(await h.min(7, 3)).to.equal(3n);
      expect(await h.min(5, 5)).to.equal(5n);
    });
  });

  describe("TransferHelper", () => {
    it("works with standard tokens (return true)", async () => {
      const { h, std, other } = await loadFixture(deploy);
      await h.safeTransfer(await std.getAddress(), other.address, 40n);
      expect(await std.balanceOf(other.address)).to.equal(40n);
      await h.safeApprove(await std.getAddress(), other.address, 9n);
      expect(await std.allowance(await h.getAddress(), other.address)).to.equal(9n);
    });

    it("works with USDT-style tokens that return nothing", async () => {
      const { h, hAddr, noReturn, user, other } = await loadFixture(deploy);
      const t = await noReturn.getAddress();
      await h.safeTransfer(t, other.address, 10n);
      expect(await noReturn.balanceOf(other.address)).to.equal(10n);
      await h.safeApprove(t, other.address, 5n);
      expect(await noReturn.allowance(hAddr, other.address)).to.equal(5n);
      await noReturn.mint(user.address, 20n);
      await noReturn.connect(user).approve(hAddr, 20n);
      await h.safeTransferFrom(t, user.address, other.address, 20n);
      expect(await noReturn.balanceOf(other.address)).to.equal(30n);
    });

    it("reverts when a token returns false", async () => {
      const { h, falseToken, user, other } = await loadFixture(deploy);
      const t = await falseToken.getAddress();
      await expect(h.safeTransfer(t, other.address, 1n)).to.be.revertedWithCustomError(
        h,
        "TransferHelper__TransferFailed",
      );
      await expect(h.safeApprove(t, other.address, 1n)).to.be.revertedWithCustomError(
        h,
        "TransferHelper__ApproveFailed",
      );
      await expect(
        h.safeTransferFrom(t, user.address, other.address, 1n),
      ).to.be.revertedWithCustomError(h, "TransferHelper__TransferFromFailed");
    });

    it("reverts when the token address has no code (a call to an EOA 'succeeds' with no data)", async () => {
      const { h, other } = await loadFixture(deploy);
      const eoa = ethers.Wallet.createRandom().address;
      await expect(h.safeTransfer(eoa, other.address, 1n)).to.be.revertedWithCustomError(
        h,
        "TransferHelper__TransferFailed",
      );
    });

    it("reverts when the token call itself reverts", async () => {
      const { h, std, user, other } = await loadFixture(deploy);
      await expect(
        h.safeTransfer(await std.getAddress(), other.address, 1_000n),
      ).to.be.revertedWithCustomError(h, "TransferHelper__TransferFailed");
      await expect(
        h.safeTransferFrom(await std.getAddress(), user.address, other.address, 1n),
      ).to.be.revertedWithCustomError(h, "TransferHelper__TransferFromFailed");
    });
  });
});
