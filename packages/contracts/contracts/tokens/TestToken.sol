// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title TestToken
/// @notice Testnet ERC20 with a public, rate-limited faucet and a hard supply cap. Used for the
///         demo markets (USDC, USDT, DAI, WBTC, LINK) and for AETH, the farm reward token.
/// @dev Has no value: anyone can claim from the faucet. The owner can mint (phase 5 uses this to
///      seed pool liquidity and fund the farm) and can renounce ownership to freeze minting.
///      Both mint paths respect MAX_SUPPLY.
contract TestToken is ERC20, Ownable {
    error TestToken__CooldownActive(uint256 readyAt);
    error TestToken__MaxSupplyExceeded();

    /// @notice Minimum time between two faucet claims by the same address.
    uint256 public constant FAUCET_COOLDOWN = 12 hours;
    /// @notice Tokens minted per faucet claim: 1,000 whole tokens.
    uint256 public immutable FAUCET_AMOUNT;
    /// @notice Hard cap on totalSupply: 1,000,000,000 whole tokens.
    uint256 public immutable MAX_SUPPLY;

    uint8 private immutable _DECIMALS;

    /// @notice Timestamp of each address's most recent faucet claim (0 = never claimed).
    mapping(address account => uint256) public lastFaucetClaim;

    /// @param name_ Token name, e.g. "Aether Test USDC".
    /// @param symbol_ Token symbol, e.g. "USDC".
    /// @param decimals_ Token decimals, e.g. 6 for USDC, 8 for WBTC.
    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_
    ) ERC20(name_, symbol_) Ownable(msg.sender) {
        _DECIMALS = decimals_;
        uint256 unit = 10 ** uint256(decimals_);
        FAUCET_AMOUNT = 1_000 * unit;
        MAX_SUPPLY = 1_000_000_000 * unit;
    }

    /// @inheritdoc ERC20
    function decimals() public view override returns (uint8) {
        return _DECIMALS;
    }

    /// @notice Mints FAUCET_AMOUNT to the caller. Allowed once per FAUCET_COOLDOWN per address.
    /// @dev Reverts with TestToken__CooldownActive(readyAt) when called too early.
    function faucet() external {
        uint256 readyAt = nextFaucetClaim(msg.sender);
        if (readyAt != 0) revert TestToken__CooldownActive(readyAt);
        lastFaucetClaim[msg.sender] = block.timestamp;
        _cappedMint(msg.sender, FAUCET_AMOUNT);
    }

    /// @notice When `account` can next use the faucet: a unix timestamp, or 0 if it can claim now.
    function nextFaucetClaim(address account) public view returns (uint256) {
        uint256 last = lastFaucetClaim[account];
        if (last == 0) return 0;
        uint256 readyAt = last + FAUCET_COOLDOWN;
        return block.timestamp >= readyAt ? 0 : readyAt;
    }

    /// @notice Owner-only mint, e.g. to seed liquidity or fund the farm. Respects MAX_SUPPLY.
    function mint(address to, uint256 amount) external onlyOwner {
        _cappedMint(to, amount);
    }

    function _cappedMint(address to, uint256 amount) private {
        if (totalSupply() + amount > MAX_SUPPLY) revert TestToken__MaxSupplyExceeded();
        _mint(to, amount);
    }
}
