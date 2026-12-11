// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title TransferHelper
/// @notice Safe wrappers for ERC20 calls and native-currency sends that tolerate tokens which
///         return nothing (e.g. USDT) and revert on tokens which return `false`.
library TransferHelper {
    error TransferHelper__ApproveFailed();
    error TransferHelper__TransferFailed();
    error TransferHelper__TransferFromFailed();
    error TransferHelper__NativeTransferFailed();

    /// @notice Calls `token.approve(to, value)`.
    function safeApprove(address token, address to, uint256 value) internal {
        // bytes4(keccak256("approve(address,uint256)")) == 0x095ea7b3
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSelector(0x095ea7b3, to, value)
        );
        if (!_succeeded(token, success, data)) revert TransferHelper__ApproveFailed();
    }

    /// @notice Calls `token.transfer(to, value)`.
    function safeTransfer(address token, address to, uint256 value) internal {
        // bytes4(keccak256("transfer(address,uint256)")) == 0xa9059cbb
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSelector(0xa9059cbb, to, value)
        );
        if (!_succeeded(token, success, data)) revert TransferHelper__TransferFailed();
    }

    /// @notice Calls `token.transferFrom(from, to, value)`.
    function safeTransferFrom(address token, address from, address to, uint256 value) internal {
        // bytes4(keccak256("transferFrom(address,address,uint256)")) == 0x23b872dd
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSelector(0x23b872dd, from, to, value)
        );
        if (!_succeeded(token, success, data)) revert TransferHelper__TransferFromFailed();
    }

    /// @notice Sends `value` wei of the chain's native currency to `to`.
    function safeTransferETH(address to, uint256 value) internal {
        (bool success, ) = to.call{value: value}("");
        if (!success) revert TransferHelper__NativeTransferFailed();
    }

    /// @dev A call succeeded if it did not revert and either returned `true`, or returned no data
    ///      from an address that actually has code (a call to an EOA / empty address also returns
    ///      success with no data, which must not count as a transfer).
    function _succeeded(
        address token,
        bool success,
        bytes memory data
    ) private view returns (bool) {
        if (!success) return false;
        if (data.length == 0) return token.code.length > 0;
        return data.length >= 32 && abi.decode(data, (bool));
    }
}
