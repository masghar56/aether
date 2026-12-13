// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title MockAggregatorV3
/// @notice TEST-ONLY stand-in for a Chainlink AggregatorV3 whose answer the test sets. Lives in
///         the keeper's integration tests (compiled there with solc 0.8.24), never in
///         packages/contracts and never deployed to a public chain.
contract MockAggregatorV3 {
    /// @notice Decimals of `answer`, like a real feed's `decimals()`.
    uint8 public immutable decimals;
    /// @notice e.g. "BTC / USD".
    string public description;

    uint80 private _roundId;
    int256 private _answer;
    uint256 private _updatedAt;

    constructor(uint8 decimals_, string memory description_, int256 answer_) {
        decimals = decimals_;
        description = description_;
        _roundId = 1;
        _answer = answer_;
        _updatedAt = block.timestamp;
    }

    /// @notice Starts a new round with `answer_`, updated now.
    function setAnswer(int256 answer_) external {
        _roundId += 1;
        _answer = answer_;
        _updatedAt = block.timestamp;
    }

    /// @notice Back-dates the current round (staleness tests).
    function setUpdatedAt(uint256 updatedAt_) external {
        _updatedAt = updatedAt_;
    }

    /// @notice Same shape as AggregatorV3Interface.latestRoundData.
    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        )
    {
        return (_roundId, _answer, _updatedAt, _updatedAt, _roundId);
    }
}
