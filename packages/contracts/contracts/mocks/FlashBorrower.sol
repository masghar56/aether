// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IAetherCallee} from "../interfaces/IAetherCallee.sol";
import {IAetherPair} from "../interfaces/IAetherPair.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title FlashBorrower
/// @notice TEST-ONLY. Flash-borrows from a pair and repays the amount encoded in `data`, in the
///         same token(s) it borrowed. It must be pre-funded with enough to cover the fee.
contract FlashBorrower is IAetherCallee {
    /// @notice Starts a flash swap. `data` = abi.encode(repay0, repay1).
    function borrow(
        address pair,
        uint256 amount0,
        uint256 amount1,
        uint256 repay0,
        uint256 repay1
    ) external {
        IAetherPair(pair).swap(amount0, amount1, address(this), abi.encode(repay0, repay1));
    }

    /// @inheritdoc IAetherCallee
    function aetherCall(address, uint256, uint256, bytes calldata data) external {
        (uint256 repay0, uint256 repay1) = abi.decode(data, (uint256, uint256));
        IAetherPair pair = IAetherPair(msg.sender);
        if (repay0 > 0) IERC20(pair.token0()).transfer(msg.sender, repay0);
        if (repay1 > 0) IERC20(pair.token1()).transfer(msg.sender, repay1);
    }
}
