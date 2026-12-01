// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";

/// @title MYRT - simulated MYR stablecoin
/// @notice Demo token for the local network only. 1 MYRT = RM 1 by system
///         rule (no reserves, no real value). 2 decimals, so 1 unit = 1 sen.
///         Only the ClaimPool (MINTER_ROLE) can mint and burn.
contract MYRT is ERC20, AccessControl {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");

    constructor() ERC20("Simulated MYR Token", "MYRT") {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    function decimals() public pure override returns (uint8) {
        return 2;
    }

    function mint(address to, uint256 amountSen) external onlyRole(MINTER_ROLE) {
        _mint(to, amountSen);
    }

    /// @dev Burning from any address is how "withdraw to bank" is simulated
    ///      for receive-only payout addresses that have no private key.
    function burn(address from, uint256 amountSen) external onlyRole(MINTER_ROLE) {
        _burn(from, amountSen);
    }
}
