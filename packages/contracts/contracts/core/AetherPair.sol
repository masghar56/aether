// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AetherERC20} from "./AetherERC20.sol";
import {Math} from "../libraries/Math.sol";
import {UQ112x112} from "../libraries/UQ112x112.sol";
import {TransferHelper} from "../libraries/TransferHelper.sol";
import {IAetherFactory} from "../interfaces/IAetherFactory.sol";
import {IAetherCallee} from "../interfaces/IAetherCallee.sol";
import {IERC20Balance} from "../interfaces/IERC20Balance.sol";

/// @title AetherPair
/// @notice A constant-product (x · y = k) market for one token pair, and the LP token for it.
/// @dev Design follows Uniswap V2, reimplemented for Solidity 0.8:
///      - The pair never pulls tokens. Callers (normally the router) transfer tokens in first and
///        then call mint / swap; the pair works out what arrived by comparing its balances to
///        the cached reserves.
///      - Checked arithmetic is the default; `unchecked` is used only where overflow is
///        impossible or where wrapping is intended (the oracle accumulators).
contract AetherPair is AetherERC20 {
    using UQ112x112 for uint224;

    // ───────────────────────────── errors ─────────────────────────────

    error AetherPair__Locked();
    error AetherPair__Forbidden();
    error AetherPair__AlreadyInitialized();
    error AetherPair__Overflow();
    error AetherPair__InsufficientLiquidityMinted();
    error AetherPair__InsufficientLiquidityBurned();
    error AetherPair__InsufficientOutputAmount();
    error AetherPair__InsufficientInputAmount();
    error AetherPair__InsufficientLiquidity();
    error AetherPair__InvalidTo();
    error AetherPair__K();

    // ───────────────────────────── events ─────────────────────────────

    event Mint(address indexed sender, uint256 amount0, uint256 amount1);
    event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to);
    event Swap(
        address indexed sender,
        uint256 amount0In,
        uint256 amount1In,
        uint256 amount0Out,
        uint256 amount1Out,
        address indexed to
    );
    event Sync(uint112 reserve0, uint112 reserve1);

    // ───────────────────────────── state ─────────────────────────────

    /// @notice LP tokens permanently locked at address(0) on the first mint. This makes the
    ///         smallest share cost at least 1e3 wei of LP, so inflating the share price to grief
    ///         later LPs (the "first depositor" attack) would cost the attacker ~1000x as much.
    uint256 public constant MINIMUM_LIQUIDITY = 10 ** 3;

    /// @notice The factory that deployed this pair (set in the constructor).
    address public immutable factory;
    /// @notice The lower-sorted token address. Set once by `initialize`.
    address public token0;
    /// @notice The higher-sorted token address. Set once by `initialize`.
    address public token1;

    // These three share one storage slot (112 + 112 + 32 = 256 bits), so reading or writing
    // the reserves costs a single SLOAD / SSTORE.
    uint112 private _reserve0;
    uint112 private _reserve1;
    uint32 private _blockTimestampLast;

    /// @notice Running sum of (reserve1 / reserve0) · seconds, as UQ112x112. It is meant to
    ///         overflow and wrap: oracles only ever subtract two snapshots, and modular
    ///         subtraction gives the right answer as long as the window is under ~2**32 seconds.
    uint256 public price0CumulativeLast;
    /// @notice Running sum of (reserve0 / reserve1) · seconds, as UQ112x112. Wraps the same way.
    uint256 public price1CumulativeLast;
    /// @notice reserve0 · reserve1 right after the most recent liquidity event. Only tracked
    ///         while the protocol fee is on.
    uint256 public kLast;

    /// @dev Reentrancy guard. 1 = unlocked, 2 = locked. Non-zero values avoid the higher
    ///      gas cost of writing to a zero slot.
    uint256 private _unlocked = 1;

    modifier lock() {
        if (_unlocked != 1) revert AetherPair__Locked();
        _unlocked = 2;
        _;
        _unlocked = 1;
    }

    // ───────────────────────────── setup ─────────────────────────────

    constructor() {
        factory = msg.sender;
    }

    /// @notice Sets the pair's tokens. Called once by the factory, right after deployment.
    /// @dev Tokens are passed in rather than taken as constructor arguments, so the creation
    ///      code has no arguments and its hash (INIT_CODE_PAIR_HASH) is the same for every pair.
    ///      That lets anyone compute a pair's address off-chain from CREATE2.
    function initialize(address _token0, address _token1) external {
        if (msg.sender != factory) revert AetherPair__Forbidden();
        if (token0 != address(0)) revert AetherPair__AlreadyInitialized();
        token0 = _token0;
        token1 = _token1;
    }

    // ───────────────────────────── views ─────────────────────────────

    /// @notice Cached reserves and the timestamp (mod 2**32) of the block they were last updated in.
    function getReserves()
        public
        view
        returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)
    {
        reserve0 = _reserve0;
        reserve1 = _reserve1;
        blockTimestampLast = _blockTimestampLast;
    }

    // ───────────────────────────── internals ─────────────────────────────

    /// @dev Writes new reserves and, once per block, adds to the price accumulators using
    ///      the reserves from *before* this block's first trade. Using pre-trade reserves means
    ///      moving the oracle requires holding a bad price across a block boundary, which is
    ///      expensive.
    function _update(uint256 balance0, uint256 balance1, uint112 r0, uint112 r1) private {
        if (balance0 > type(uint112).max || balance1 > type(uint112).max) {
            revert AetherPair__Overflow();
        }
        uint32 blockTimestamp = uint32(block.timestamp % 2 ** 32);
        unchecked {
            // Wraps around once uint32 timestamps roll over (year 2106). That's intended:
            // the modular difference is still the correct number of elapsed seconds.
            uint32 timeElapsed = blockTimestamp - _blockTimestampLast;
            if (timeElapsed > 0 && r0 != 0 && r1 != 0) {
                // price = other reserve / this reserve, in UQ112x112. Multiplying by seconds can
                // exceed 2**256 over the pair's lifetime; that wrap is part of the oracle design.
                price0CumulativeLast += uint256(UQ112x112.encode(r1).uqdiv(r0)) * timeElapsed;
                price1CumulativeLast += uint256(UQ112x112.encode(r0).uqdiv(r1)) * timeElapsed;
            }
        }
        _reserve0 = uint112(balance0);
        _reserve1 = uint112(balance1);
        _blockTimestampLast = blockTimestamp;
        emit Sync(uint112(balance0), uint112(balance1));
    }

    /// @dev If the protocol fee is on, mints LP to `feeTo` equal to 1/6 of the growth in
    ///      sqrt(k) since the last liquidity event. Charging only at mint and burn (not on every
    ///      swap) saves gas on swaps.
    ///
    ///      We need the share s of new LP (minted against supply S) that is worth
    ///      φ = 1/6 of the growth from √k₁ to √k₂:
    ///          s / (S + s) = φ · (√k₂ − √k₁) / √k₂
    ///      Solving with φ = 1/6:
    ///          s = S · (√k₂ − √k₁) / (5 · √k₂ + √k₁)
    /// @return feeOn Whether the protocol fee is currently enabled.
    function _mintFee(uint112 r0, uint112 r1) private returns (bool feeOn) {
        address feeTo = IAetherFactory(factory).feeTo();
        feeOn = feeTo != address(0);
        uint256 _kLast = kLast; // gas: one SLOAD
        if (feeOn) {
            if (_kLast != 0) {
                uint256 rootK = Math.sqrt(uint256(r0) * r1);
                uint256 rootKLast = Math.sqrt(_kLast);
                if (rootK > rootKLast) {
                    uint256 numerator = totalSupply * (rootK - rootKLast);
                    uint256 denominator = rootK * 5 + rootKLast;
                    uint256 liquidity = numerator / denominator;
                    if (liquidity > 0) _mint(feeTo, liquidity);
                }
            }
        } else if (_kLast != 0) {
            // The fee was turned off: clear kLast so turning it back on later doesn't charge
            // for growth that happened while it was off.
            kLast = 0;
        }
    }

    // ───────────────────────────── core actions ─────────────────────────────
    // These are low-level: they trust the caller to have transferred tokens in first and do
    // no slippage checks. End users should go through the router (phase 2).

    /// @notice Mints LP tokens to `to` for the tokens deposited since the last sync.
    /// @return liquidity Amount of LP minted.
    function mint(address to) external lock returns (uint256 liquidity) {
        (uint112 r0, uint112 r1, ) = getReserves();
        uint256 balance0 = IERC20Balance(token0).balanceOf(address(this));
        uint256 balance1 = IERC20Balance(token1).balanceOf(address(this));
        uint256 amount0 = balance0 - r0;
        uint256 amount1 = balance1 - r1;

        bool feeOn = _mintFee(r0, r1);
        // Read after _mintFee, which may have minted more LP.
        uint256 _totalSupply = totalSupply;
        if (_totalSupply == 0) {
            // First deposit: LP supply starts at the geometric mean of the deposits, which
            // doesn't depend on the starting price. MINIMUM_LIQUIDITY is burned forever.
            liquidity = Math.sqrt(amount0 * amount1) - MINIMUM_LIQUIDITY;
            _mint(address(0), MINIMUM_LIQUIDITY);
        } else {
            // Later deposits get LP for the smaller of the two ratios, so depositing at a
            // ratio other than the pool's just donates the extra to existing LPs.
            liquidity = Math.min((amount0 * _totalSupply) / r0, (amount1 * _totalSupply) / r1);
        }
        if (liquidity == 0) revert AetherPair__InsufficientLiquidityMinted();
        _mint(to, liquidity);

        _update(balance0, balance1, r0, r1);
        if (feeOn) kLast = uint256(_reserve0) * _reserve1;
        emit Mint(msg.sender, amount0, amount1);
    }

    /// @notice Burns the LP tokens held by this pair and sends both underlying tokens, pro rata, to `to`.
    /// @dev The caller transfers LP to the pair first, then calls burn.
    function burn(address to) external lock returns (uint256 amount0, uint256 amount1) {
        (uint112 r0, uint112 r1, ) = getReserves();
        address _token0 = token0; // gas
        address _token1 = token1; // gas
        uint256 balance0 = IERC20Balance(_token0).balanceOf(address(this));
        uint256 balance1 = IERC20Balance(_token1).balanceOf(address(this));
        uint256 liquidity = balanceOf[address(this)];

        bool feeOn = _mintFee(r0, r1);
        uint256 _totalSupply = totalSupply; // after _mintFee
        // Pay out from balances, not reserves, so tokens sent here by mistake (or not yet
        // synced) are shared pro rata as well.
        amount0 = (liquidity * balance0) / _totalSupply;
        amount1 = (liquidity * balance1) / _totalSupply;
        if (amount0 == 0 || amount1 == 0) revert AetherPair__InsufficientLiquidityBurned();

        _burn(address(this), liquidity);
        TransferHelper.safeTransfer(_token0, to, amount0);
        TransferHelper.safeTransfer(_token1, to, amount1);
        balance0 = IERC20Balance(_token0).balanceOf(address(this));
        balance1 = IERC20Balance(_token1).balanceOf(address(this));

        _update(balance0, balance1, r0, r1);
        if (feeOn) kLast = uint256(_reserve0) * _reserve1;
        emit Burn(msg.sender, amount0, amount1, to);
    }

    /// @notice Sends `amount0Out` / `amount1Out` to `to`. If `data` is non-empty, then calls
    ///         `to.aetherCall(...)` (a flash swap). Either way, by the end the caller must have
    ///         paid in enough tokens for the k-invariant (after fees) to hold.
    /// @dev The 0.30% fee: each input is counted at 99.7% when checking k:
    ///          (1000·b0 − 3·in0) · (1000·b1 − 3·in1) ≥ r0 · r1 · 1000²
    ///      Overflow is impossible: b ≤ 2**112 after _update's check, so each factor is
    ///      < 2**122 and the product < 2**244. The right side is < 2**224 · 2**20.
    function swap(
        uint256 amount0Out,
        uint256 amount1Out,
        address to,
        bytes calldata data
    ) external lock {
        if (amount0Out == 0 && amount1Out == 0) revert AetherPair__InsufficientOutputAmount();
        (uint112 r0, uint112 r1, ) = getReserves();
        if (amount0Out >= r0 || amount1Out >= r1) revert AetherPair__InsufficientLiquidity();

        uint256 balance0;
        uint256 balance1;
        {
            // Scoped to avoid "stack too deep".
            address _token0 = token0;
            address _token1 = token1;
            if (to == _token0 || to == _token1) revert AetherPair__InvalidTo();
            // Optimistic transfer: send first, then check the invariant.
            if (amount0Out > 0) TransferHelper.safeTransfer(_token0, to, amount0Out);
            if (amount1Out > 0) TransferHelper.safeTransfer(_token1, to, amount1Out);
            if (data.length > 0) {
                IAetherCallee(to).aetherCall(msg.sender, amount0Out, amount1Out, data);
            }
            balance0 = IERC20Balance(_token0).balanceOf(address(this));
            balance1 = IERC20Balance(_token1).balanceOf(address(this));
        }

        // Inputs = whatever arrived beyond (old reserve − amount sent out).
        uint256 amount0In = balance0 > r0 - amount0Out ? balance0 - (r0 - amount0Out) : 0;
        uint256 amount1In = balance1 > r1 - amount1Out ? balance1 - (r1 - amount1Out) : 0;
        if (amount0In == 0 && amount1In == 0) revert AetherPair__InsufficientInputAmount();

        {
            // Scoped to avoid "stack too deep".
            uint256 balance0Adjusted = balance0 * 1000 - amount0In * 3;
            uint256 balance1Adjusted = balance1 * 1000 - amount1In * 3;
            if (balance0Adjusted * balance1Adjusted < uint256(r0) * r1 * 1000 ** 2) {
                revert AetherPair__K();
            }
        }

        _update(balance0, balance1, r0, r1);
        emit Swap(msg.sender, amount0In, amount1In, amount0Out, amount1Out, to);
    }

    /// @notice Sends any balance beyond the reserves to `to`, so balances match reserves again.
    function skim(address to) external lock {
        address _token0 = token0; // gas
        address _token1 = token1; // gas
        TransferHelper.safeTransfer(
            _token0,
            to,
            IERC20Balance(_token0).balanceOf(address(this)) - _reserve0
        );
        TransferHelper.safeTransfer(
            _token1,
            to,
            IERC20Balance(_token1).balanceOf(address(this)) - _reserve1
        );
    }

    /// @notice Sets the reserves to the current balances, e.g. after someone donated tokens directly.
    function sync() external lock {
        _update(
            IERC20Balance(token0).balanceOf(address(this)),
            IERC20Balance(token1).balanceOf(address(this)),
            _reserve0,
            _reserve1
        );
    }
}
