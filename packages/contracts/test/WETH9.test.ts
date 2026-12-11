import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { getSigners } from "./helpers";

describe("WETH9", () => {
  async function deployWeth() {
    const [user] = await getSigners(1);
    const weth = await ethers.deployContract("WETH9", ["Wrapped Ether", "WETH"]);
    return { weth, user };
  }

  it("has the given name/symbol and 18 decimals", async () => {
    const { weth } = await loadFixture(deployWeth);
    expect(await weth.name()).to.equal("Wrapped Ether");
    expect(await weth.symbol()).to.equal("WETH");
    expect(await weth.decimals()).to.equal(18n);
  });

  it("deposit -> withdraw round-trips native currency 1:1", async () => {
    const { weth, user } = await loadFixture(deployWeth);
    const amount = ethers.parseEther("1.5");
    const wethAddress = await weth.getAddress();

    await expect(weth.deposit({ value: amount }))
      .to.emit(weth, "Deposit")
      .withArgs(user.address, amount);
    expect(await weth.balanceOf(user.address)).to.equal(amount);
    expect(await weth.totalSupply()).to.equal(amount);
    expect(await ethers.provider.getBalance(wethAddress)).to.equal(amount);

    // Async matchers can't be chained, so assert the event and the balance changes separately
    // on the same transaction.
    const tx = weth.withdraw(amount);
    await expect(tx).to.emit(weth, "Withdrawal").withArgs(user.address, amount);
    await expect(tx).to.changeEtherBalances([user, weth], [amount, -amount]);
    expect(await weth.balanceOf(user.address)).to.equal(0n);
    expect(await weth.totalSupply()).to.equal(0n);
  });

  it("sending native currency directly wraps it (receive)", async () => {
    const { weth, user } = await loadFixture(deployWeth);
    await user.sendTransaction({ to: await weth.getAddress(), value: 42n });
    expect(await weth.balanceOf(user.address)).to.equal(42n);
  });

  it("cannot withdraw more than the balance", async () => {
    const { weth } = await loadFixture(deployWeth);
    await weth.deposit({ value: 1n });
    await expect(weth.withdraw(2n)).to.be.revertedWithCustomError(
      weth,
      "WETH9__InsufficientBalance",
    );
  });
});
