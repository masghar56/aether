// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Math} from "../libraries/Math.sol";
import {TransferHelper} from "../libraries/TransferHelper.sol";

/// @title LibrariesHarness
/// @notice TEST-ONLY. Exposes Math and TransferHelper for direct testing.
contract LibrariesHarness {
    /// @notice See Math.sqrt.
    function sqrt(uint256 y) external pure returns (uint256) {
        return Math.sqrt(y);
    }

    /// @notice See Math.min.
    function min(uint256 x, uint256 y) external pure returns (uint256) {
        return Math.min(x, y);
    }

    /// @notice See TransferHelper.safeApprove.
    function safeApprove(address token, address to, uint256 value) external {
        TransferHelper.safeApprove(token, to, value);
    }

    /// @notice See TransferHelper.safeTransfer.
    function safeTransfer(address token, address to, uint256 value) external {
        TransferHelper.safeTransfer(token, to, value);
    }

    /// @notice See TransferHelper.safeTransferFrom.
    function safeTransferFrom(address token, address from, address to, uint256 value) external {
        TransferHelper.safeTransferFrom(token, from, to, value);
    }
}
