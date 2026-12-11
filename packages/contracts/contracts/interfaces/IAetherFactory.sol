// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IAetherFactory
/// @notice External surface of the Aether pair factory.
interface IAetherFactory {
    event PairCreated(address indexed token0, address indexed token1, address pair, uint256 index);

    // solhint-disable-next-line func-name-mixedcase
    function INIT_CODE_PAIR_HASH() external view returns (bytes32);
    function feeTo() external view returns (address);
    function feeToSetter() external view returns (address);

    function getPair(address tokenA, address tokenB) external view returns (address pair);
    function allPairs(uint256 index) external view returns (address pair);
    function allPairsLength() external view returns (uint256);

    function createPair(address tokenA, address tokenB) external returns (address pair);

    function setFeeTo(address newFeeTo) external;
    function setFeeToSetter(address newFeeToSetter) external;
}
