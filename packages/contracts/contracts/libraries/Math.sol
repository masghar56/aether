// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Math
/// @notice Small integer helpers used by the AMM core.
library Math {
    /// @notice Returns the smaller of two numbers.
    function min(uint256 x, uint256 y) internal pure returns (uint256 z) {
        z = x < y ? x : y;
    }

    /// @notice Integer square root, rounded down, via the Babylonian (Heron's) method.
    /// @dev Starting from z = y and iterating x_{n+1} = (y / x_n + x_n) / 2 converges
    ///      monotonically down to floor(sqrt(y)). For y in {1, 2, 3} the answer is 1; for 0 it is 0.
    function sqrt(uint256 y) internal pure returns (uint256 z) {
        if (y > 3) {
            z = y;
            // (y / 2 + 1) is a safe first guess that cannot overflow, unlike (y + 1) / 2 at max uint.
            uint256 x = y / 2 + 1;
            while (x < z) {
                z = x;
                x = (y / x + x) / 2;
            }
        } else if (y != 0) {
            z = 1;
        }
        // else z = 0 (default)
    }
}
