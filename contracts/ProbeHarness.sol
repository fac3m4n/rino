// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IHederaTokenService {
    function associateTokens(address account, address[] memory tokens) external returns (int64 responseCode);
}

interface ISwapRouter {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata params) external payable returns (uint256 amountOut);
}

interface ILendingPool {
    function deposit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external;
    function withdraw(address asset, uint256 amount, address to) external returns (uint256);
}

/// Holds small balances of allowlisted tokens so the Risk agent can simulate exact calls, including the
/// exit leg, through the mirror node's /api/v1/contracts/call. Probe functions are meant for simulation
/// only and are owner-gated so nobody can trigger real round trips on-chain.
contract ProbeHarness {
    address private constant HTS = address(0x167);
    int64 private constant HTS_SUCCESS = 22;

    address public immutable owner;

    error NotOwner();
    error AssociateFailed(int64 responseCode);

    constructor() {
        owner = msg.sender;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function associate(address[] calldata tokens) external onlyOwner {
        int64 rc = IHederaTokenService(HTS).associateTokens(address(this), tokens);
        if (rc != HTS_SUCCESS) revert AssociateFailed(rc);
    }

    function sweep(address token, address to, uint256 amount) external onlyOwner {
        IERC20(token).transfer(to, amount);
    }

    /// Real one-way swap, used only to stock the harness.
    function swapExactIn(address router, bytes calldata path, address tokenIn, uint256 amountIn, uint256 minOut)
        external
        onlyOwner
        returns (uint256)
    {
        IERC20(tokenIn).approve(router, amountIn);
        return _swap(router, path, amountIn, minOut);
    }

    /// Swap tokenIn -> tokenOut, then sell everything received back. Amounts are measured from balances.
    function probeSwapRoundTrip(
        address router,
        bytes calldata pathIn,
        bytes calldata pathOut,
        address tokenIn,
        address tokenOut,
        uint256 amountIn
    ) external onlyOwner returns (uint256 received, uint256 returned) {
        uint256 outBefore = IERC20(tokenOut).balanceOf(address(this));
        IERC20(tokenIn).approve(router, amountIn);
        _swap(router, pathIn, amountIn, 0);
        received = IERC20(tokenOut).balanceOf(address(this)) - outBefore;

        uint256 inBefore = IERC20(tokenIn).balanceOf(address(this));
        IERC20(tokenOut).approve(router, received);
        _swap(router, pathOut, received, 0);
        returned = IERC20(tokenIn).balanceOf(address(this)) - inBefore;
    }

    /// Transfer to a recipient and measure what actually arrives (catches HTS custom fees).
    function probeTransfer(address token, address to, uint256 amount)
        external
        onlyOwner
        returns (uint256 sent, uint256 received)
    {
        uint256 senderBefore = IERC20(token).balanceOf(address(this));
        uint256 recipientBefore = IERC20(token).balanceOf(to);
        IERC20(token).transfer(to, amount);
        sent = senderBefore - IERC20(token).balanceOf(address(this));
        received = IERC20(token).balanceOf(to) - recipientBefore;
    }

    /// Deposit into an Aave v2 style pool, then withdraw everything.
    function probeLendRoundTrip(address pool, address asset, uint256 amount)
        external
        onlyOwner
        returns (uint256 deposited, uint256 withdrawn)
    {
        uint256 before = IERC20(asset).balanceOf(address(this));
        IERC20(asset).approve(pool, amount);
        ILendingPool(pool).deposit(asset, amount, address(this), 0);
        deposited = before - IERC20(asset).balanceOf(address(this));

        uint256 mid = IERC20(asset).balanceOf(address(this));
        ILendingPool(pool).withdraw(asset, type(uint256).max, address(this));
        withdrawn = IERC20(asset).balanceOf(address(this)) - mid;
    }

    function _swap(address router, bytes calldata path, uint256 amountIn, uint256 minOut) private returns (uint256) {
        return ISwapRouter(router).exactInput(
            ISwapRouter.ExactInputParams({
                path: path,
                recipient: address(this),
                deadline: block.timestamp + 300,
                amountIn: amountIn,
                amountOutMinimum: minOut
            })
        );
    }
}
