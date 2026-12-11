// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IERC20Balance
/// @notice The one ERC20 read the pair needs: `balanceOf`.
interface IERC20Balance {
    function balanceOf(address account) external view returns (uint256);
}
