// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IAetherCallee} from "../interfaces/IAetherCallee.sol";
import {IAetherPair} from "../interfaces/IAetherPair.sol";

/// @title ReentrantCallee
/// @notice TEST-ONLY. Tries to re-enter the pair's `swap` from inside the flash-swap callback,
///         which the pair's `lock` modifier must reject.
contract ReentrantCallee is IAetherCallee {
    /// @notice Starts a flash swap whose callback re-enters `swap`.
    function attack(address pair, uint256 amount0Out) external {
        IAetherPair(pair).swap(amount0Out, 0, address(this), hex"01");
    }

    /// @inheritdoc IAetherCallee
    function aetherCall(address, uint256 amount0, uint256, bytes calldata) external {
        IAetherPair(msg.sender).swap(amount0 / 2, 0, address(this), hex"01");
    }
}
