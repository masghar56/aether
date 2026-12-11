// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {WETH9} from "../periphery/WETH9.sol";

/// @title EtherRejecter
/// @notice TEST-ONLY. Reverts on any native-currency transfer to it, to exercise the
///         "native transfer failed" paths in WETH9 and TransferHelper.
contract EtherRejecter {
    error EtherRejecter__NoThanks();

    receive() external payable {
        revert EtherRejecter__NoThanks();
    }

    /// @notice Wraps msg.value into `weth`, then tries to unwrap it back to this contract.
    function depositAndWithdraw(address payable weth) external payable {
        WETH9(weth).deposit{value: msg.value}();
        WETH9(weth).withdraw(msg.value);
    }
}
