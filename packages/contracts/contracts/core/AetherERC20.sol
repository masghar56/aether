// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IAetherERC20} from "../interfaces/IAetherERC20.sol";

/// @title AetherERC20
/// @notice Minimal ERC20 with EIP-2612 `permit`, used as the LP token of every Aether pair.
/// @dev Intentionally NOT built on OpenZeppelin's ERC20: the pair needs exactly this surface,
///      and the EIP-712 domain must be bound to each pair's own address so permits signed for
///      one pair can never be replayed on another.
contract AetherERC20 is IAetherERC20 {
    error AetherERC20__InsufficientBalance();
    error AetherERC20__InsufficientAllowance();
    error AetherERC20__PermitExpired();
    error AetherERC20__InvalidSignature();

    /// @inheritdoc IAetherERC20
    string public constant name = "Aether LP";
    /// @inheritdoc IAetherERC20
    string public constant symbol = "AETH-LP";
    /// @inheritdoc IAetherERC20
    uint8 public constant decimals = 18;

    /// @inheritdoc IAetherERC20
    uint256 public totalSupply;
    /// @inheritdoc IAetherERC20
    mapping(address owner => uint256) public balanceOf;
    /// @inheritdoc IAetherERC20
    mapping(address owner => mapping(address spender => uint256)) public allowance;

    /// @inheritdoc IAetherERC20
    /// @dev keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)")
    bytes32 public constant PERMIT_TYPEHASH =
        0x6e71edae12b1b97f4d1f60370fef10105fa2faae0126114a169c64845d6126c9;

    /// @inheritdoc IAetherERC20
    mapping(address owner => uint256) public nonces;

    bytes32 private constant _EIP712_DOMAIN_TYPEHASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 private constant _NAME_HASH = keccak256(bytes(name));
    bytes32 private constant _VERSION_HASH = keccak256(bytes("1"));

    /// @dev The domain separator is cached for the deployment chain, and recomputed if the chain
    ///      id ever changes (e.g. after a hard fork) so signatures can't be replayed cross-chain.
    uint256 private immutable _CACHED_CHAIN_ID;
    bytes32 private immutable _CACHED_DOMAIN_SEPARATOR;

    constructor() {
        _CACHED_CHAIN_ID = block.chainid;
        _CACHED_DOMAIN_SEPARATOR = _buildDomainSeparator();
    }

    // ───────────────────────────── EIP-2612 ─────────────────────────────

    /// @inheritdoc IAetherERC20
    // solhint-disable-next-line func-name-mixedcase
    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return
            block.chainid == _CACHED_CHAIN_ID ? _CACHED_DOMAIN_SEPARATOR : _buildDomainSeparator();
    }

    /// @inheritdoc IAetherERC20
    function permit(
        address owner,
        address spender,
        uint256 value,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        if (deadline < block.timestamp) revert AetherERC20__PermitExpired();
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(PERMIT_TYPEHASH, owner, spender, value, nonces[owner]++, deadline)
                )
            )
        );
        address recovered = ecrecover(digest, v, r, s);
        // ecrecover returns address(0) for malformed signatures; never let that match `owner`.
        if (recovered == address(0) || recovered != owner) revert AetherERC20__InvalidSignature();
        _approve(owner, spender, value);
    }

    // ───────────────────────────── ERC20 ─────────────────────────────

    /// @inheritdoc IAetherERC20
    function approve(address spender, uint256 value) external returns (bool) {
        _approve(msg.sender, spender, value);
        return true;
    }

    /// @inheritdoc IAetherERC20
    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    /// @inheritdoc IAetherERC20
    /// @dev An allowance of type(uint256).max is treated as infinite and never decremented.
    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < value) revert AetherERC20__InsufficientAllowance();
            unchecked {
                allowance[from][msg.sender] = allowed - value;
            }
        }
        _transfer(from, to, value);
        return true;
    }

    // ───────────────────────────── internals ─────────────────────────────

    function _mint(address to, uint256 value) internal {
        totalSupply += value;
        // Cannot overflow: the sum of all balances never exceeds totalSupply (checked above).
        unchecked {
            balanceOf[to] += value;
        }
        emit Transfer(address(0), to, value);
    }

    function _burn(address from, uint256 value) internal {
        uint256 balance = balanceOf[from];
        if (balance < value) revert AetherERC20__InsufficientBalance();
        unchecked {
            balanceOf[from] = balance - value;
            // Cannot underflow: value <= balance <= totalSupply.
            totalSupply -= value;
        }
        emit Transfer(from, address(0), value);
    }

    function _approve(address owner, address spender, uint256 value) private {
        allowance[owner][spender] = value;
        emit Approval(owner, spender, value);
    }

    function _transfer(address from, address to, uint256 value) private {
        uint256 balance = balanceOf[from];
        if (balance < value) revert AetherERC20__InsufficientBalance();
        unchecked {
            balanceOf[from] = balance - value;
            // Cannot overflow: total of all balances is bounded by totalSupply.
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }

    function _buildDomainSeparator() private view returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    _EIP712_DOMAIN_TYPEHASH,
                    _NAME_HASH,
                    _VERSION_HASH,
                    block.chainid,
                    address(this)
                )
            );
    }
}
