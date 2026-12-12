// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/**
 * @title Multicall3 (local-node stand-in)
 * @notice The `aggregate3` subset of the canonical Multicall3 (mds1/multicall, MIT) that viem
 * uses to batch reads. Public testnets already have the canonical contract at
 * 0xcA11bde05977b3631167028862bE2a173976CA11; a fresh `hardhat node` doesn't, so the local
 * deploy places this contract's runtime code at that address (`hardhat_setCode`). Never
 * deployed to a public chain. Not prefixed `Aether`: it stands in for a third-party contract.
 */
contract Multicall3 {
    struct Call3 {
        address target;
        bool allowFailure;
        bytes callData;
    }

    struct Result {
        bool success;
        bytes returnData;
    }

    /// @notice A call that didn't allow failure reverted.
    error Multicall3__CallFailed(uint256 index);

    /**
     * @notice Calls each target in order; a failed call with `allowFailure` is reported in its
     * result instead of reverting the batch.
     * @param calls The calls to make.
     * @return returnData One result per call, in order.
     */
    function aggregate3(
        Call3[] calldata calls
    ) external payable returns (Result[] memory returnData) {
        uint256 length = calls.length;
        returnData = new Result[](length);
        for (uint256 i = 0; i < length; ++i) {
            Call3 calldata c = calls[i];
            (bool ok, bytes memory ret) = c.target.call(c.callData);
            if (!ok && !c.allowFailure) revert Multicall3__CallFailed(i);
            returnData[i] = Result(ok, ret);
        }
    }

    /// @notice The current block number.
    /// @return blockNumber `block.number`.
    function getBlockNumber() external view returns (uint256 blockNumber) {
        blockNumber = block.number;
    }

    /// @notice The current block timestamp.
    /// @return timestamp `block.timestamp`.
    function getCurrentBlockTimestamp() external view returns (uint256 timestamp) {
        timestamp = block.timestamp;
    }

    /// @notice An address's native balance.
    /// @param addr The address.
    /// @return balance Its balance in wei.
    function getEthBalance(address addr) external view returns (uint256 balance) {
        balance = addr.balance;
    }

    /// @notice The chain id.
    /// @return chainid `block.chainid`.
    function getChainId() external view returns (uint256 chainid) {
        chainid = block.chainid;
    }
}
