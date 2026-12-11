// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IWETH
/// @notice The parts of a WETH9-style wrapped-native token the router uses.
interface IWETH {
    function deposit() external payable;
    function withdraw(uint256 amount) external;
    function transfer(address to, uint256 value) external returns (bool);
}
