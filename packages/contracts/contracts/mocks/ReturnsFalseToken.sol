// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ReturnsFalseToken
/// @notice TEST-ONLY. ERC20-shaped token whose approve/transfer/transferFrom do nothing and
///         return `false` instead of reverting.
contract ReturnsFalseToken {
    /// @notice Always returns false.
    function approve(address, uint256) external pure returns (bool) {
        return false;
    }

    /// @notice Always returns false.
    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }

    /// @notice Always returns false.
    function transferFrom(address, address, uint256) external pure returns (bool) {
        return false;
    }
}
