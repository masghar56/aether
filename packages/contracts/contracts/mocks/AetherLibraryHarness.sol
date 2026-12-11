// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AetherLibrary} from "../libraries/AetherLibrary.sol";

/// @title AetherLibraryHarness
/// @notice Test-only wrapper exposing AetherLibrary's internal functions externally.
contract AetherLibraryHarness {
    /// @notice See AetherLibrary.sortTokens.
    function sortTokens(address a, address b) external pure returns (address, address) {
        return AetherLibrary.sortTokens(a, b);
    }

    /// @notice See AetherLibrary.pairFor.
    function pairFor(address factory, address a, address b) external view returns (address) {
        return AetherLibrary.pairFor(factory, a, b);
    }

    /// @notice See AetherLibrary.pairForCreate2.
    function pairForCreate2(
        address factory,
        address a,
        address b,
        bytes32 initCodeHash
    ) external pure returns (address) {
        return AetherLibrary.pairForCreate2(factory, a, b, initCodeHash);
    }

    /// @notice See AetherLibrary.getReserves.
    function getReserves(
        address factory,
        address a,
        address b
    ) external view returns (uint256, uint256) {
        return AetherLibrary.getReserves(factory, a, b);
    }
}
