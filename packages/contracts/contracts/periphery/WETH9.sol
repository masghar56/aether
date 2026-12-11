// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title WETH9
/// @notice Wraps the chain's native currency (ETH, POL, tBNB, AVAX) 1:1 as an 18-decimal ERC20,
///         following the canonical WETH9 design.
/// @dev Rewritten for 0.8.24 with custom errors. Name and symbol are constructor arguments so
///      each chain gets an accurate token (e.g. "Wrapped AVAX" / "WAVAX"). Phase 5 deploys one
///      per chain; we don't depend on any canonical testnet WETH.
///      Like the original: totalSupply is the contract's native balance, and an allowance of
///      type(uint256).max is never decremented.
contract WETH9 {
    error WETH9__InsufficientBalance();
    error WETH9__InsufficientAllowance();
    error WETH9__NativeTransferFailed();

    event Approval(address indexed owner, address indexed spender, uint256 value);
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Deposit(address indexed to, uint256 amount);
    event Withdrawal(address indexed from, uint256 amount);

    /// @notice Token name, e.g. "Wrapped Ether".
    string public name;
    /// @notice Token symbol, e.g. "WETH".
    string public symbol;
    /// @notice Always 18, matching the native currency.
    uint8 public constant decimals = 18;

    /// @notice Wrapped balance of each account.
    mapping(address account => uint256) public balanceOf;
    /// @notice Allowance granted by `owner` to `spender`.
    mapping(address owner => mapping(address spender => uint256)) public allowance;

    constructor(string memory name_, string memory symbol_) {
        name = name_;
        symbol = symbol_;
    }

    /// @notice Sending native currency directly wraps it for the sender.
    receive() external payable {
        deposit();
    }

    /// @notice Wraps `msg.value` of native currency for `msg.sender`.
    function deposit() public payable {
        balanceOf[msg.sender] += msg.value;
        emit Deposit(msg.sender, msg.value);
    }

    /// @notice Burns `amount` of wrapped tokens and sends the same amount of native currency.
    /// @dev The balance is reduced before the external call (checks-effects-interactions).
    ///      Uses `call` rather than `transfer`, so contract wallets that need more than
    ///      2300 gas can still withdraw.
    function withdraw(uint256 amount) external {
        uint256 balance = balanceOf[msg.sender];
        if (balance < amount) revert WETH9__InsufficientBalance();
        unchecked {
            balanceOf[msg.sender] = balance - amount;
        }
        emit Withdrawal(msg.sender, amount);
        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert WETH9__NativeTransferFailed();
    }

    /// @notice Total wrapped supply. Always equals the contract's native balance.
    function totalSupply() external view returns (uint256) {
        return address(this).balance;
    }

    /// @notice Lets `spender` move up to `value` of the caller's tokens.
    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    /// @notice Transfers `value` from the caller to `to`.
    function transfer(address to, uint256 value) external returns (bool) {
        return transferFrom(msg.sender, to, value);
    }

    /// @notice Transfers `value` from `from` to `to`, using allowance unless the caller is `from`.
    function transferFrom(address from, address to, uint256 value) public returns (bool) {
        uint256 balance = balanceOf[from];
        if (balance < value) revert WETH9__InsufficientBalance();

        if (from != msg.sender) {
            uint256 allowed = allowance[from][msg.sender];
            if (allowed != type(uint256).max) {
                if (allowed < value) revert WETH9__InsufficientAllowance();
                unchecked {
                    allowance[from][msg.sender] = allowed - value;
                }
            }
        }

        unchecked {
            balanceOf[from] = balance - value;
            // Cannot overflow: total of all balances <= the contract's native balance.
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
        return true;
    }
}
