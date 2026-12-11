// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IAetherFactory} from "../interfaces/IAetherFactory.sol";
import {IAetherPair} from "../interfaces/IAetherPair.sol";
import {IWETH} from "../interfaces/IWETH.sol";
import {AetherLibrary} from "../libraries/AetherLibrary.sol";
import {TransferHelper} from "../libraries/TransferHelper.sol";

/// @title AetherRouter02
/// @notice The user-facing entry point. Adds and removes liquidity with slippage bounds and
///         swaps exact-in or exact-out along multi-hop paths, with native-currency wrappers
///         (via WETH9) for each.
/// @dev The pair contracts do no slippage or deadline checks; this contract does.
///      Every pair lookup goes through AetherLibrary.pairFor (the factory's `getPair`), never a
///      hard-coded init-code hash.
///      Not included: the "SupportingFeeOnTransferTokens" swap variants. Aether's test tokens
///      are standard ERC20s, and those variants work out amounts from balance deltas, which makes
///      the router's invariant tests more complicated for no benefit here.
contract AetherRouter02 {
    error AetherRouter__Expired();
    error AetherRouter__InsufficientAAmount();
    error AetherRouter__InsufficientBAmount();
    error AetherRouter__InsufficientOutputAmount();
    error AetherRouter__ExcessiveInputAmount();
    error AetherRouter__InvalidPath();
    error AetherRouter__OnlyWETH();

    /// @notice The AetherFactory whose pairs this router trades.
    address public immutable factory;
    /// @notice The chain's WETH9 deployment (wrapped native currency).
    address public immutable WETH;

    /// @dev Reverts once `deadline` (a unix timestamp) has passed, so a transaction that sat
    ///      in the mempool can't execute later at a stale price.
    modifier ensure(uint256 deadline) {
        if (deadline < block.timestamp) revert AetherRouter__Expired();
        _;
    }

    constructor(address _factory, address _WETH) {
        factory = _factory;
        WETH = _WETH;
    }

    /// @dev Only WETH may send native currency here (when we unwrap). Anything else would be
    ///      stranded, since the router never holds funds between calls.
    receive() external payable {
        if (msg.sender != WETH) revert AetherRouter__OnlyWETH();
    }

    // ═════════════════════════════ add liquidity ═════════════════════════════

    /// @dev Works out how much of each token to deposit: as close to the desired amounts as
    ///      possible at the pool's current ratio, and no less than the minimums. Creates the
    ///      pair if it doesn't exist yet; the first depositor then sets the price.
    function _addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin
    ) internal returns (uint256 amountA, uint256 amountB) {
        if (IAetherFactory(factory).getPair(tokenA, tokenB) == address(0)) {
            IAetherFactory(factory).createPair(tokenA, tokenB);
        }
        (uint256 reserveA, uint256 reserveB) = AetherLibrary.getReserves(factory, tokenA, tokenB);
        if (reserveA == 0 && reserveB == 0) {
            (amountA, amountB) = (amountADesired, amountBDesired);
        } else {
            // Use all of A and the matching amount of B. If that needs more B than desired,
            // use all of B and the matching amount of A instead.
            uint256 amountBOptimal = AetherLibrary.quote(amountADesired, reserveA, reserveB);
            if (amountBOptimal <= amountBDesired) {
                if (amountBOptimal < amountBMin) revert AetherRouter__InsufficientBAmount();
                (amountA, amountB) = (amountADesired, amountBOptimal);
            } else {
                uint256 amountAOptimal = AetherLibrary.quote(amountBDesired, reserveB, reserveA);
                // amountAOptimal <= amountADesired always holds here, because quote is monotonic.
                assert(amountAOptimal <= amountADesired);
                if (amountAOptimal < amountAMin) revert AetherRouter__InsufficientAAmount();
                (amountA, amountB) = (amountAOptimal, amountBDesired);
            }
        }
    }

    /// @notice Deposits up to the desired amounts of two tokens and mints LP to `to`.
    /// @dev The caller must have approved this router for both tokens.
    function addLiquidity(
        address tokenA,
        address tokenB,
        uint256 amountADesired,
        uint256 amountBDesired,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256 amountA, uint256 amountB, uint256 liquidity) {
        (amountA, amountB) = _addLiquidity(
            tokenA,
            tokenB,
            amountADesired,
            amountBDesired,
            amountAMin,
            amountBMin
        );
        address pair = AetherLibrary.pairFor(factory, tokenA, tokenB);
        TransferHelper.safeTransferFrom(tokenA, msg.sender, pair, amountA);
        TransferHelper.safeTransferFrom(tokenB, msg.sender, pair, amountB);
        liquidity = IAetherPair(pair).mint(to);
    }

    /// @notice Like addLiquidity, but one side is the native currency (sent as `msg.value`).
    ///         Any native currency not needed at the pool ratio is refunded.
    function addLiquidityETH(
        address token,
        uint256 amountTokenDesired,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline
    )
        external
        payable
        ensure(deadline)
        returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)
    {
        (amountToken, amountETH) = _addLiquidity(
            token,
            WETH,
            amountTokenDesired,
            msg.value,
            amountTokenMin,
            amountETHMin
        );
        address pair = AetherLibrary.pairFor(factory, token, WETH);
        TransferHelper.safeTransferFrom(token, msg.sender, pair, amountToken);
        IWETH(WETH).deposit{value: amountETH}();
        TransferHelper.safeTransfer(WETH, pair, amountETH);
        liquidity = IAetherPair(pair).mint(to);
        if (msg.value > amountETH) {
            TransferHelper.safeTransferETH(msg.sender, msg.value - amountETH);
        }
    }

    // ═════════════════════════════ remove liquidity ═════════════════════════════

    /// @notice Burns `liquidity` LP from the caller and sends both tokens to `to`, as long as
    ///         each amount meets its minimum.
    /// @dev The caller must have approved this router for the pair's LP token (or use the
    ///      *WithPermit variant).
    function removeLiquidity(
        address tokenA,
        address tokenB,
        uint256 liquidity,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline
    ) public ensure(deadline) returns (uint256 amountA, uint256 amountB) {
        address pair = AetherLibrary.pairFor(factory, tokenA, tokenB);
        // Send the LP to the pair, then burn it there.
        TransferHelper.safeTransferFrom(pair, msg.sender, pair, liquidity);
        (uint256 amount0, uint256 amount1) = IAetherPair(pair).burn(to);
        (address token0, ) = AetherLibrary.sortTokens(tokenA, tokenB);
        (amountA, amountB) = tokenA == token0 ? (amount0, amount1) : (amount1, amount0);
        if (amountA < amountAMin) revert AetherRouter__InsufficientAAmount();
        if (amountB < amountBMin) revert AetherRouter__InsufficientBAmount();
    }

    /// @notice Like removeLiquidity for a token/WETH pair, paying out native currency instead of WETH.
    function removeLiquidityETH(
        address token,
        uint256 liquidity,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline
    ) public ensure(deadline) returns (uint256 amountToken, uint256 amountETH) {
        // Burn to this router first, so it can unwrap WETH before paying `to`.
        (amountToken, amountETH) = removeLiquidity(
            token,
            WETH,
            liquidity,
            amountTokenMin,
            amountETHMin,
            address(this),
            deadline
        );
        TransferHelper.safeTransfer(token, to, amountToken);
        IWETH(WETH).withdraw(amountETH);
        TransferHelper.safeTransferETH(to, amountETH);
    }

    /// @notice removeLiquidity, authorised by an EIP-2612 LP-token signature instead of a
    ///         separate approve transaction.
    /// @param approveMax If true, the signature approves type(uint256).max instead of `liquidity`.
    function removeLiquidityWithPermit(
        address tokenA,
        address tokenB,
        uint256 liquidity,
        uint256 amountAMin,
        uint256 amountBMin,
        address to,
        uint256 deadline,
        bool approveMax,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external returns (uint256 amountA, uint256 amountB) {
        {
            // Scoped to avoid "stack too deep".
            address pair = AetherLibrary.pairFor(factory, tokenA, tokenB);
            uint256 value = approveMax ? type(uint256).max : liquidity;
            IAetherPair(pair).permit(msg.sender, address(this), value, deadline, v, r, s);
        }
        (amountA, amountB) = removeLiquidity(
            tokenA,
            tokenB,
            liquidity,
            amountAMin,
            amountBMin,
            to,
            deadline
        );
    }

    /// @notice removeLiquidityETH, authorised by an EIP-2612 LP-token signature.
    /// @param approveMax If true, the signature approves type(uint256).max instead of `liquidity`.
    function removeLiquidityETHWithPermit(
        address token,
        uint256 liquidity,
        uint256 amountTokenMin,
        uint256 amountETHMin,
        address to,
        uint256 deadline,
        bool approveMax,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external returns (uint256 amountToken, uint256 amountETH) {
        {
            // Scoped to avoid "stack too deep".
            address pair = AetherLibrary.pairFor(factory, token, WETH);
            uint256 value = approveMax ? type(uint256).max : liquidity;
            IAetherPair(pair).permit(msg.sender, address(this), value, deadline, v, r, s);
        }
        (amountToken, amountETH) = removeLiquidityETH(
            token,
            liquidity,
            amountTokenMin,
            amountETHMin,
            to,
            deadline
        );
    }

    // ═════════════════════════════ swaps ═════════════════════════════

    /// @dev Runs the swap along `path`. Expects `amounts[0]` of path[0] to already be in the
    ///      first pair. Each hop's output goes straight to the next pair (no round trip through
    ///      the router); the last hop pays `_to`.
    function _swap(uint256[] memory amounts, address[] memory path, address _to) internal {
        for (uint256 i; i < path.length - 1; i++) {
            (address input, address output) = (path[i], path[i + 1]);
            (address token0, ) = AetherLibrary.sortTokens(input, output);
            uint256 amountOut = amounts[i + 1];
            (uint256 amount0Out, uint256 amount1Out) = input == token0
                ? (uint256(0), amountOut)
                : (amountOut, uint256(0));
            address to =
                i < path.length - 2 ? AetherLibrary.pairFor(factory, output, path[i + 2]) : _to;
            IAetherPair(AetherLibrary.pairFor(factory, input, output)).swap(
                amount0Out,
                amount1Out,
                to,
                new bytes(0)
            );
        }
    }

    /// @notice Swaps exactly `amountIn` of path[0] for at least `amountOutMin` of path[last].
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        amounts = AetherLibrary.getAmountsOut(factory, amountIn, path);
        if (amounts[amounts.length - 1] < amountOutMin) {
            revert AetherRouter__InsufficientOutputAmount();
        }
        TransferHelper.safeTransferFrom(
            path[0],
            msg.sender,
            AetherLibrary.pairFor(factory, path[0], path[1]),
            amounts[0]
        );
        _swap(amounts, path, to);
    }

    /// @notice Swaps at most `amountInMax` of path[0] for exactly `amountOut` of path[last].
    function swapTokensForExactTokens(
        uint256 amountOut,
        uint256 amountInMax,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        amounts = AetherLibrary.getAmountsIn(factory, amountOut, path);
        if (amounts[0] > amountInMax) revert AetherRouter__ExcessiveInputAmount();
        TransferHelper.safeTransferFrom(
            path[0],
            msg.sender,
            AetherLibrary.pairFor(factory, path[0], path[1]),
            amounts[0]
        );
        _swap(amounts, path, to);
    }

    /// @notice Swaps exactly `msg.value` of native currency for at least `amountOutMin` of path[last].
    /// @dev path[0] must be WETH.
    function swapExactETHForTokens(
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external payable ensure(deadline) returns (uint256[] memory amounts) {
        if (path[0] != WETH) revert AetherRouter__InvalidPath();
        amounts = AetherLibrary.getAmountsOut(factory, msg.value, path);
        if (amounts[amounts.length - 1] < amountOutMin) {
            revert AetherRouter__InsufficientOutputAmount();
        }
        IWETH(WETH).deposit{value: amounts[0]}();
        TransferHelper.safeTransfer(
            WETH,
            AetherLibrary.pairFor(factory, path[0], path[1]),
            amounts[0]
        );
        _swap(amounts, path, to);
    }

    /// @notice Swaps at most `amountInMax` of path[0] for exactly `amountOut` of native currency.
    /// @dev path[last] must be WETH.
    function swapTokensForExactETH(
        uint256 amountOut,
        uint256 amountInMax,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        if (path[path.length - 1] != WETH) revert AetherRouter__InvalidPath();
        amounts = AetherLibrary.getAmountsIn(factory, amountOut, path);
        if (amounts[0] > amountInMax) revert AetherRouter__ExcessiveInputAmount();
        TransferHelper.safeTransferFrom(
            path[0],
            msg.sender,
            AetherLibrary.pairFor(factory, path[0], path[1]),
            amounts[0]
        );
        _swap(amounts, path, address(this));
        IWETH(WETH).withdraw(amounts[amounts.length - 1]);
        TransferHelper.safeTransferETH(to, amounts[amounts.length - 1]);
    }

    /// @notice Swaps exactly `amountIn` of path[0] for at least `amountOutMin` of native currency.
    /// @dev path[last] must be WETH.
    function swapExactTokensForETH(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external ensure(deadline) returns (uint256[] memory amounts) {
        if (path[path.length - 1] != WETH) revert AetherRouter__InvalidPath();
        amounts = AetherLibrary.getAmountsOut(factory, amountIn, path);
        if (amounts[amounts.length - 1] < amountOutMin) {
            revert AetherRouter__InsufficientOutputAmount();
        }
        TransferHelper.safeTransferFrom(
            path[0],
            msg.sender,
            AetherLibrary.pairFor(factory, path[0], path[1]),
            amounts[0]
        );
        _swap(amounts, path, address(this));
        IWETH(WETH).withdraw(amounts[amounts.length - 1]);
        TransferHelper.safeTransferETH(to, amounts[amounts.length - 1]);
    }

    /// @notice Swaps native currency for exactly `amountOut` of path[last]. Any `msg.value`
    ///         beyond the required input is refunded.
    /// @dev path[0] must be WETH.
    function swapETHForExactTokens(
        uint256 amountOut,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external payable ensure(deadline) returns (uint256[] memory amounts) {
        if (path[0] != WETH) revert AetherRouter__InvalidPath();
        amounts = AetherLibrary.getAmountsIn(factory, amountOut, path);
        if (amounts[0] > msg.value) revert AetherRouter__ExcessiveInputAmount();
        IWETH(WETH).deposit{value: amounts[0]}();
        TransferHelper.safeTransfer(
            WETH,
            AetherLibrary.pairFor(factory, path[0], path[1]),
            amounts[0]
        );
        _swap(amounts, path, to);
        if (msg.value > amounts[0]) {
            TransferHelper.safeTransferETH(msg.sender, msg.value - amounts[0]);
        }
    }

    // ═════════════════════════════ library passthroughs ═════════════════════════════
    // So the frontend can get every quote from one address.

    /// @notice See AetherLibrary.quote.
    function quote(
        uint256 amountA,
        uint256 reserveA,
        uint256 reserveB
    ) external pure returns (uint256 amountB) {
        return AetherLibrary.quote(amountA, reserveA, reserveB);
    }

    /// @notice See AetherLibrary.getAmountOut.
    function getAmountOut(
        uint256 amountIn,
        uint256 reserveIn,
        uint256 reserveOut
    ) external pure returns (uint256 amountOut) {
        return AetherLibrary.getAmountOut(amountIn, reserveIn, reserveOut);
    }

    /// @notice See AetherLibrary.getAmountIn.
    function getAmountIn(
        uint256 amountOut,
        uint256 reserveIn,
        uint256 reserveOut
    ) external pure returns (uint256 amountIn) {
        return AetherLibrary.getAmountIn(amountOut, reserveIn, reserveOut);
    }

    /// @notice See AetherLibrary.getAmountsOut.
    function getAmountsOut(
        uint256 amountIn,
        address[] calldata path
    ) external view returns (uint256[] memory amounts) {
        return AetherLibrary.getAmountsOut(factory, amountIn, path);
    }

    /// @notice See AetherLibrary.getAmountsIn.
    function getAmountsIn(
        uint256 amountOut,
        address[] calldata path
    ) external view returns (uint256[] memory amounts) {
        return AetherLibrary.getAmountsIn(factory, amountOut, path);
    }
}
