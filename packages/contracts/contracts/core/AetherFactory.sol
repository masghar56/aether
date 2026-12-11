// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {AetherPair} from "./AetherPair.sol";
import {IAetherFactory} from "../interfaces/IAetherFactory.sol";

/// @title AetherFactory
/// @notice Deploys and indexes Aether pairs, one per token pair, and holds the protocol-fee switch.
contract AetherFactory is IAetherFactory {
    error AetherFactory__IdenticalAddresses();
    error AetherFactory__ZeroAddress();
    error AetherFactory__PairExists();
    error AetherFactory__Forbidden();

    /// @inheritdoc IAetherFactory
    /// @dev keccak256 of AetherPair's creation code. Pairs are deployed with
    ///      CREATE2(salt = keccak256(abi.encodePacked(token0, token1))), so a pair's address is
    ///      keccak256(0xff ++ factory ++ salt ++ INIT_CODE_PAIR_HASH)[12:], computable off-chain
    ///      with no RPC call. The periphery library hard-codes this value. It changes whenever
    ///      AetherPair's bytecode changes (source, compiler version or settings).
    bytes32 public constant INIT_CODE_PAIR_HASH = keccak256(type(AetherPair).creationCode);

    /// @inheritdoc IAetherFactory
    address public feeTo;
    /// @inheritdoc IAetherFactory
    address public feeToSetter;

    /// @inheritdoc IAetherFactory
    /// @dev Filled in both orders, so getPair[a][b] == getPair[b][a].
    mapping(address tokenA => mapping(address tokenB => address pair)) public getPair;
    /// @inheritdoc IAetherFactory
    address[] public allPairs;

    /// @param _feeToSetter Account allowed to turn the protocol fee on or off and choose its recipient.
    constructor(address _feeToSetter) {
        feeToSetter = _feeToSetter;
    }

    /// @inheritdoc IAetherFactory
    function allPairsLength() external view returns (uint256) {
        return allPairs.length;
    }

    /// @inheritdoc IAetherFactory
    function createPair(address tokenA, address tokenB) external returns (address pair) {
        if (tokenA == tokenB) revert AetherFactory__IdenticalAddresses();
        (address token0, address token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        // After sorting, checking token0 alone catches either input being zero.
        if (token0 == address(0)) revert AetherFactory__ZeroAddress();
        if (getPair[token0][token1] != address(0)) revert AetherFactory__PairExists();

        bytes32 salt = keccak256(abi.encodePacked(token0, token1));
        // `new ... {salt: ...}` is CREATE2 with the contract's creation code (no constructor
        // args), giving the same address as the off-chain INIT_CODE_PAIR_HASH formula.
        pair = address(new AetherPair{salt: salt}());
        AetherPair(pair).initialize(token0, token1);

        getPair[token0][token1] = pair;
        getPair[token1][token0] = pair;
        allPairs.push(pair);
        emit PairCreated(token0, token1, pair, allPairs.length);
    }

    /// @inheritdoc IAetherFactory
    /// @dev Setting address(0) turns the protocol fee off.
    function setFeeTo(address newFeeTo) external {
        if (msg.sender != feeToSetter) revert AetherFactory__Forbidden();
        feeTo = newFeeTo;
    }

    /// @inheritdoc IAetherFactory
    function setFeeToSetter(address newFeeToSetter) external {
        if (msg.sender != feeToSetter) revert AetherFactory__Forbidden();
        feeToSetter = newFeeToSetter;
    }
}
