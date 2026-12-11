// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title NoReturnToken
/// @notice TEST-ONLY. USDT-style token: approve/transfer/transferFrom return nothing at all.
contract NoReturnToken {
    /// @notice Balance of each account.
    mapping(address account => uint256) public balanceOf;
    /// @notice Allowance granted by `owner` to `spender`.
    mapping(address owner => mapping(address spender => uint256)) public allowance;

    /// @notice Unrestricted mint (test use only).
    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    /// @notice Sets allowance; returns nothing.
    function approve(address spender, uint256 value) external {
        allowance[msg.sender][spender] = value;
    }

    /// @notice Moves tokens; returns nothing.
    function transfer(address to, uint256 value) external {
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
    }

    /// @notice Moves tokens using allowance; returns nothing.
    function transferFrom(address from, address to, uint256 value) external {
        allowance[from][msg.sender] -= value;
        balanceOf[from] -= value;
        balanceOf[to] += value;
    }
}
