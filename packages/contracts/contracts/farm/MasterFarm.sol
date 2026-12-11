// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title MasterFarm
/// @notice Stake LP tokens, earn AETH. Follows the SushiSwap MasterChef design, reimplemented:
///         every block emits `rewardPerBlock` AETH, split across pools by `allocPoint`, then
///         within a pool by each staker's share of that pool.
/// @dev Main differences from MasterChef:
///      - **No minting.** Rewards are paid from AETH the farm already holds (funded by the deployer
///        in phase 5). `_safeRewardTransfer` pays what's available and emits RewardShortfall for
///        the rest. An unfunded farm pays nothing.
///      - **Duplicate LP tokens are rejected** (`isLpRegistered`). Registering one LP in two pools
///        would make both pools count the same balance, a known MasterChef footgun.
///      - The reward token can't be added as an LP, or staked AETH would mix with the reward funds.
///      - Each pool tracks its own `totalStaked` instead of using `lpToken.balanceOf(this)`, so LP
///        sent straight to the farm can't dilute the accounting.
///      - `add`, `set` and `setRewardPerBlock` always run massUpdatePools first, so a change only
///        affects blocks after it (nobody is repriced retroactively).
///
///      Accounting, per pool: accRewardPerShare is the total reward earned by one staked LP wei since
///      the pool started, scaled by 1e12. A user's pending reward is
///          amount · accRewardPerShare / 1e12 − rewardDebt
///      and rewardDebt is reset to amount · accRewardPerShare / 1e12 whenever they settle.
contract MasterFarm is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    error MasterFarm__DuplicatePool();
    error MasterFarm__RewardTokenNotAllowed();
    error MasterFarm__ZeroAddress();
    error MasterFarm__InvalidPool();
    error MasterFarm__InsufficientStake();

    struct PoolInfo {
        IERC20 lpToken; // the token staked in this pool
        uint256 allocPoint; // this pool's share of the per-block emission
        uint256 lastRewardBlock; // last block rewards were accounted up to
        uint256 accRewardPerShare; // reward per staked wei, × ACC_PRECISION
        uint256 totalStaked; // sum of all users' `amount` in this pool
    }

    struct UserInfo {
        uint256 amount; // LP staked
        uint256 rewardDebt; // reward already accounted for (see contract docs)
    }

    event Deposit(address indexed user, uint256 indexed pid, uint256 amount);
    event Withdraw(address indexed user, uint256 indexed pid, uint256 amount);
    event EmergencyWithdraw(address indexed user, uint256 indexed pid, uint256 amount);
    event Harvest(address indexed user, uint256 indexed pid, uint256 amount);
    event PoolAdded(uint256 indexed pid, address indexed lpToken, uint256 allocPoint);
    event AllocPointSet(uint256 indexed pid, uint256 oldAllocPoint, uint256 newAllocPoint);
    event RewardPerBlockSet(uint256 oldRewardPerBlock, uint256 newRewardPerBlock);
    /// @notice The farm held less reward than `requested`; it paid `paid` and the rest is forfeited.
    event RewardShortfall(address indexed user, uint256 requested, uint256 paid);

    /// @notice Fixed-point scale of accRewardPerShare.
    uint256 public constant ACC_PRECISION = 1e12;

    /// @notice The token paid as rewards (AETH).
    IERC20 public immutable rewardToken;
    /// @notice First block that earns rewards.
    uint256 public immutable startBlock;
    /// @notice Reward emitted per block across all pools.
    uint256 public rewardPerBlock;
    /// @notice Sum of all pools' allocPoint.
    uint256 public totalAllocPoint;

    /// @notice All pools, indexed by pid.
    PoolInfo[] public poolInfo;
    /// @notice Each user's position in each pool.
    mapping(uint256 pid => mapping(address user => UserInfo)) public userInfo;
    /// @notice True once an LP token has a pool (no duplicates).
    mapping(address lpToken => bool) public isLpRegistered;

    /// @param _rewardToken AETH.
    /// @param _rewardPerBlock Reward emitted per block across all pools.
    /// @param _startBlock First block that earns rewards (if in the past, rewards start at once).
    constructor(
        IERC20 _rewardToken,
        uint256 _rewardPerBlock,
        uint256 _startBlock
    ) Ownable(msg.sender) {
        if (address(_rewardToken) == address(0)) revert MasterFarm__ZeroAddress();
        rewardToken = _rewardToken;
        rewardPerBlock = _rewardPerBlock;
        startBlock = _startBlock;
    }

    modifier validPool(uint256 pid) {
        if (pid >= poolInfo.length) revert MasterFarm__InvalidPool();
        _;
    }

    // ═════════════════════════════ views ═════════════════════════════

    /// @notice Number of pools.
    function poolLength() external view returns (uint256) {
        return poolInfo.length;
    }

    /// @notice Reward `user` would get by harvesting in the current block. Includes blocks since
    ///         the pool was last updated. Doesn't account for a shortfall in the farm's balance.
    function pendingReward(
        uint256 pid,
        address user
    ) external view validPool(pid) returns (uint256) {
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage u = userInfo[pid][user];
        uint256 acc = pool.accRewardPerShare;
        if (block.number > pool.lastRewardBlock && pool.totalStaked != 0) {
            acc += (_poolReward(pool) * ACC_PRECISION) / pool.totalStaked;
        }
        return (u.amount * acc) / ACC_PRECISION - u.rewardDebt;
    }

    // ═════════════════════════════ admin ═════════════════════════════

    /// @notice Adds a pool for `lpToken` with weight `allocPoint`.
    /// @dev Reverts on duplicates, on the reward token, and on address(0).
    function add(uint256 allocPoint, IERC20 lpToken) external onlyOwner {
        address lp = address(lpToken);
        if (lp == address(0)) revert MasterFarm__ZeroAddress();
        if (lp == address(rewardToken)) revert MasterFarm__RewardTokenNotAllowed();
        if (isLpRegistered[lp]) revert MasterFarm__DuplicatePool();

        massUpdatePools();
        isLpRegistered[lp] = true;
        totalAllocPoint += allocPoint;
        poolInfo.push(
            PoolInfo({
                lpToken: lpToken,
                allocPoint: allocPoint,
                lastRewardBlock: block.number > startBlock ? block.number : startBlock,
                accRewardPerShare: 0,
                totalStaked: 0
            })
        );
        emit PoolAdded(poolInfo.length - 1, lp, allocPoint);
    }

    /// @notice Changes a pool's weight. All pools are settled first, so earlier blocks keep the old weights.
    function set(uint256 pid, uint256 allocPoint) external onlyOwner validPool(pid) {
        massUpdatePools();
        PoolInfo storage pool = poolInfo[pid];
        uint256 old = pool.allocPoint;
        totalAllocPoint = totalAllocPoint - old + allocPoint;
        pool.allocPoint = allocPoint;
        emit AllocPointSet(pid, old, allocPoint);
    }

    /// @notice Changes the emission rate. All pools are settled first, so earlier blocks keep the old rate.
    function setRewardPerBlock(uint256 newRewardPerBlock) external onlyOwner {
        massUpdatePools();
        emit RewardPerBlockSet(rewardPerBlock, newRewardPerBlock);
        rewardPerBlock = newRewardPerBlock;
    }

    // ═════════════════════════════ accounting ═════════════════════════════

    /// @notice Brings every pool's accounting up to the current block.
    /// @dev Gas grows with the number of pools; fine for the handful we run on testnets.
    function massUpdatePools() public {
        uint256 length = poolInfo.length;
        for (uint256 pid; pid < length; ++pid) {
            updatePool(pid);
        }
    }

    /// @notice Brings one pool's accounting up to the current block.
    function updatePool(uint256 pid) public validPool(pid) {
        PoolInfo storage pool = poolInfo[pid];
        if (block.number <= pool.lastRewardBlock) return;
        if (pool.totalStaked == 0) {
            // Nobody staked: nothing earns these blocks' rewards, and they aren't carried forward.
            pool.lastRewardBlock = block.number;
            return;
        }
        pool.accRewardPerShare += (_poolReward(pool) * ACC_PRECISION) / pool.totalStaked;
        pool.lastRewardBlock = block.number;
    }

    /// @dev This pool's reward for the blocks since lastRewardBlock (caller checks block.number > it).
    function _poolReward(PoolInfo storage pool) private view returns (uint256) {
        if (totalAllocPoint == 0) return 0;
        uint256 blocks = block.number - pool.lastRewardBlock;
        return (blocks * rewardPerBlock * pool.allocPoint) / totalAllocPoint;
    }

    // ═════════════════════════════ user actions ═════════════════════════════

    /// @notice Stakes `amount` of the pool's LP, harvesting any pending reward first.
    ///         `amount` = 0 works as a harvest.
    function deposit(uint256 pid, uint256 amount) external nonReentrant validPool(pid) {
        updatePool(pid);
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage u = userInfo[pid][msg.sender];

        _settle(pid, pool, u);
        if (amount > 0) {
            pool.lpToken.safeTransferFrom(msg.sender, address(this), amount);
            u.amount += amount;
            pool.totalStaked += amount;
        }
        u.rewardDebt = (u.amount * pool.accRewardPerShare) / ACC_PRECISION;
        emit Deposit(msg.sender, pid, amount);
    }

    /// @notice Unstakes `amount` of LP, also paying any pending reward.
    function withdraw(uint256 pid, uint256 amount) external nonReentrant validPool(pid) {
        UserInfo storage u = userInfo[pid][msg.sender];
        if (u.amount < amount) revert MasterFarm__InsufficientStake();
        updatePool(pid);
        PoolInfo storage pool = poolInfo[pid];

        _settle(pid, pool, u);
        if (amount > 0) {
            u.amount -= amount;
            pool.totalStaked -= amount;
        }
        u.rewardDebt = (u.amount * pool.accRewardPerShare) / ACC_PRECISION;
        if (amount > 0) pool.lpToken.safeTransfer(msg.sender, amount);
        emit Withdraw(msg.sender, pid, amount);
    }

    /// @notice Pays out pending reward without changing the stake.
    function harvest(uint256 pid) external nonReentrant validPool(pid) {
        updatePool(pid);
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage u = userInfo[pid][msg.sender];
        _settle(pid, pool, u);
        u.rewardDebt = (u.amount * pool.accRewardPerShare) / ACC_PRECISION;
    }

    /// @notice Returns all staked LP right away, giving up any pending reward. For emergencies,
    ///         e.g. if the reward token is broken. Makes no reward-token calls.
    /// @dev The pool is settled up to this block *before* the stake leaves totalStaked. Otherwise
    ///      the next update would split the blocks since lastRewardBlock over the smaller
    ///      remaining stake, retroactively handing the leaver's forfeited share to everyone else.
    ///      (MasterChef has this flaw.) updatePool is pure arithmetic, so the exit is still safe.
    ///      The forfeited reward stays in the farm's balance.
    function emergencyWithdraw(uint256 pid) external nonReentrant validPool(pid) {
        updatePool(pid);
        PoolInfo storage pool = poolInfo[pid];
        UserInfo storage u = userInfo[pid][msg.sender];
        uint256 amount = u.amount;
        u.amount = 0;
        u.rewardDebt = 0;
        pool.totalStaked -= amount;
        pool.lpToken.safeTransfer(msg.sender, amount);
        emit EmergencyWithdraw(msg.sender, pid, amount);
    }

    // ═════════════════════════════ internals ═════════════════════════════

    /// @dev Pays the user's pending reward for this pool (if any). The caller updates rewardDebt.
    function _settle(uint256 pid, PoolInfo storage pool, UserInfo storage u) private {
        if (u.amount == 0) return;
        uint256 pending = (u.amount * pool.accRewardPerShare) / ACC_PRECISION - u.rewardDebt;
        if (pending == 0) return;
        uint256 paid = _safeRewardTransfer(msg.sender, pending);
        emit Harvest(msg.sender, pid, paid);
    }

    /// @dev Pays min(amount, farm's reward balance). Emits RewardShortfall if that's less than
    ///      `amount`; the unpaid part is forfeited (the caller's rewardDebt covers all of it).
    function _safeRewardTransfer(address to, uint256 amount) private returns (uint256 paid) {
        uint256 balance = rewardToken.balanceOf(address(this));
        paid = amount > balance ? balance : amount;
        if (paid < amount) emit RewardShortfall(to, amount, paid);
        if (paid > 0) rewardToken.safeTransfer(to, paid);
    }
}
