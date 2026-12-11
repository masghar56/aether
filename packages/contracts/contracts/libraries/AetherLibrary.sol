// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IAetherFactory} from "../interfaces/IAetherFactory.sol";
import {IAetherPair} from "../interfaces/IAetherPair.sol";

/// @title AetherLibrary
/// @notice Pricing math and pair lookup used by the router (and mirrored by the frontend).
/// @dev Pair addresses are looked up from the factory (`getPair`) rather than derived from a
///      hard-coded INIT_CODE_PAIR_HASH. The hash changes with every byte of AetherPair's
///      creation code (including comments, via the metadata hash), and a stale copy would make
///      the router silently send tokens to an address with no pair. The CREATE2 formula is kept
///      as `pairForCreate2` with the hash passed in, for tests and off-chain tooling only.
library AetherLibrary {
    error AetherLibrary__IdenticalAddresses();
    error AetherLibrary__ZeroAddress();
    error AetherLibrary__InsufficientAmount();
    error AetherLibrary__InsufficientLiquidity();
    error AetherLibrary__InvalidPath();
    error AetherLibrary__PairNotFound();

    /// @notice Sorts two token addresses the same way the factory does (ascending).
    function sortTokens(
        address tokenA,
        address tokenB
    ) internal pure returns (address token0, address token1) {
        if (tokenA == tokenB) revert AetherLibrary__IdenticalAddresses();
        (token0, token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        if (token0 == address(0)) revert AetherLibrary__ZeroAddress();
    }

    /// @notice The pair for `tokenA`/`tokenB`, read from the factory.
    /// @dev Reverts with `AetherLibrary__PairNotFound` instead of returning address(0), so no caller
    ///      can transfer tokens to a pair that doesn't exist.
    function pairFor(
        address factory,
        address tokenA,
        address tokenB
    ) internal view returns (address pair) {
        sortTokens(tokenA, tokenB); // validates the inputs (identical / zero address)
        pair = IAetherFactory(factory).getPair(tokenA, tokenB);
        if (pair == address(0)) revert AetherLibrary__PairNotFound();
    }

    /// @notice CREATE2-derived pair address, with no external calls.
    /// @dev For tests and off-chain tooling only. The router must use `pairFor`. Returns an
    ///      address whether or not a pair has been deployed there.
    /// @param initCodeHash keccak256 of AetherPair's creation code (`factory.INIT_CODE_PAIR_HASH()`).
    function pairForCreate2(
        address factory,
        address tokenA,
        address tokenB,
        bytes32 initCodeHash
    ) internal pure returns (address pair) {
        (address token0, address token1) = sortTokens(tokenA, tokenB);
        pair = address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            hex"ff",
                            factory,
                            keccak256(abi.encodePacked(token0, token1)),
                            initCodeHash
                        )
                    )
                )
            )
        );
    }

    /// @notice The pair's reserves, returned in the caller's (tokenA, tokenB) order.
    function getReserves(
        address factory,
        address tokenA,
        address tokenB
    ) internal view returns (uint256 reserveA, uint256 reserveB) {
        (address token0, ) = sortTokens(tokenA, tokenB);
        (uint112 reserve0, uint112 reserve1, ) = IAetherPair(pairFor(factory, tokenA, tokenB))
            .getReserves();
        (reserveA, reserveB) = tokenA == token0 ? (reserve0, reserve1) : (reserve1, reserve0);
    }

    /// @notice How much of B is worth `amountA` of A at the current reserve ratio, with no fee or
    ///         price impact. Used to size the second side of a liquidity deposit.
    function quote(
        uint256 amountA,
        uint256 reserveA,
        uint256 reserveB
    ) internal pure returns (uint256 amountB) {
        if (amountA == 0) revert AetherLibrary__InsufficientAmount();
        if (reserveA == 0 || reserveB == 0) revert AetherLibrary__InsufficientLiquidity();
        amountB = (amountA * reserveB) / reserveA;
    }

    /// @notice Largest output for an exact input, after the 0.30% fee.
    /// @dev From (x + 0.997·Δx)(y − Δy) = x·y:
    ///          Δy = 997·Δx·y / (1000·x + 997·Δx)
    ///      Rounds down, so the pair's k check always passes.
    function getAmountOut(
        uint256 amountIn,
        uint256 reserveIn,
        uint256 reserveOut
    ) internal pure returns (uint256 amountOut) {
        if (amountIn == 0) revert AetherLibrary__InsufficientAmount();
        if (reserveIn == 0 || reserveOut == 0) revert AetherLibrary__InsufficientLiquidity();
        uint256 amountInWithFee = amountIn * 997;
        uint256 numerator = amountInWithFee * reserveOut;
        uint256 denominator = reserveIn * 1000 + amountInWithFee;
        amountOut = numerator / denominator;
    }

    /// @notice Smallest input that buys an exact output, after the 0.30% fee.
    /// @dev Inverse of getAmountOut:
    ///          Δx = 1000·x·Δy / (997·(y − Δy)) + 1
    ///      The +1 rounds up, so the input is always enough.
    function getAmountIn(
        uint256 amountOut,
        uint256 reserveIn,
        uint256 reserveOut
    ) internal pure returns (uint256 amountIn) {
        if (amountOut == 0) revert AetherLibrary__InsufficientAmount();
        if (reserveIn == 0 || reserveOut == 0) revert AetherLibrary__InsufficientLiquidity();
        // Buying the whole reserve (or more) is impossible at any price.
        if (amountOut >= reserveOut) revert AetherLibrary__InsufficientLiquidity();
        uint256 numerator = reserveIn * amountOut * 1000;
        uint256 denominator = (reserveOut - amountOut) * 997;
        amountIn = numerator / denominator + 1;
    }

    /// @notice Applies getAmountOut along `path`. Returns every intermediate amount;
    ///         amounts[0] = amountIn and amounts[last] = the final output.
    function getAmountsOut(
        address factory,
        uint256 amountIn,
        address[] memory path
    ) internal view returns (uint256[] memory amounts) {
        if (path.length < 2) revert AetherLibrary__InvalidPath();
        amounts = new uint256[](path.length);
        amounts[0] = amountIn;
        for (uint256 i; i < path.length - 1; i++) {
            (uint256 reserveIn, uint256 reserveOut) = getReserves(factory, path[i], path[i + 1]);
            amounts[i + 1] = getAmountOut(amounts[i], reserveIn, reserveOut);
        }
    }

    /// @notice Applies getAmountIn backwards along `path`. amounts[last] = amountOut and
    ///         amounts[0] = the input required.
    function getAmountsIn(
        address factory,
        uint256 amountOut,
        address[] memory path
    ) internal view returns (uint256[] memory amounts) {
        if (path.length < 2) revert AetherLibrary__InvalidPath();
        amounts = new uint256[](path.length);
        amounts[amounts.length - 1] = amountOut;
        for (uint256 i = path.length - 1; i > 0; i--) {
            (uint256 reserveIn, uint256 reserveOut) = getReserves(factory, path[i - 1], path[i]);
            amounts[i - 1] = getAmountIn(amounts[i], reserveIn, reserveOut);
        }
    }
}
