// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IAetherCallee
/// @notice Implemented by contracts that receive flash swaps from an Aether pair.
interface IAetherCallee {
    /// @notice Called by the pair after optimistically sending `amount0`/`amount1` to the
    ///         recipient, when `swap` is invoked with non-empty `data`. The callee must return
    ///         enough tokens to the pair (plus the 0.30% fee) before this call ends.
    /// @param sender The `msg.sender` of the original `swap` call.
    function aetherCall(
        address sender,
        uint256 amount0,
        uint256 amount1,
        bytes calldata data
    ) external;
}
