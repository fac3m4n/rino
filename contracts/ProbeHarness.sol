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

interface IConcentratedLiquidityPool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    /// SaucerSwap charges its LP mint fee (HBAR) at the pool and reverts with MF() if it isn't sent.
    function mint(address recipient, int24 tickLower, int24 tickUpper, uint128 amount, bytes calldata data)
        external
        payable
        returns (uint256 amount0, uint256 amount1);
    function burn(int24 tickLower, int24 tickUpper, uint128 amount) external returns (uint256 amount0, uint256 amount1);
    function collect(address recipient, int24 tickLower, int24 tickUpper, uint128 amount0Requested, uint128 amount1Requested)
        external
        returns (uint128 amount0, uint128 amount1);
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
    address private activePool;

    struct LpProbe {
        address pool;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        // Optional price shock between adding and removing liquidity (shockAmountIn = 0 skips it).
        address router;
        bytes shockPath;
        address shockTokenIn;
        uint256 shockAmountIn;
    }

    struct LpResult {
        uint256 deposited0;
        uint256 deposited1;
        uint256 returned0;
        uint256 returned1;
        uint256 hbarSpent;
        uint160 sqrtPriceBefore;
        uint160 sqrtPriceAfter;
    }

    error NotOwner();
    error NotActivePool();
    error AssociateFailed(int64 responseCode);

    constructor() {
        owner = msg.sender;
    }

    receive() external payable {}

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

    /// Add liquidity directly at the pool (the position manager's LP NFT mint doesn't simulate), optionally
    /// move the price, then burn and collect. Returned amounts include any swap fees earned.
    function probeLpRoundTrip(LpProbe calldata p) external payable onlyOwner returns (LpResult memory r) {
        IConcentratedLiquidityPool pool = IConcentratedLiquidityPool(p.pool);
        uint256 hbarBefore = address(this).balance;
        r.sqrtPriceBefore = _sqrtPrice(p.pool);

        activePool = p.pool;
        (r.deposited0, r.deposited1) =
            pool.mint{value: msg.value}(address(this), p.tickLower, p.tickUpper, p.liquidity, "");
        activePool = address(0);

        if (p.shockAmountIn > 0) {
            IERC20(p.shockTokenIn).approve(p.router, p.shockAmountIn);
            _swap(p.router, p.shockPath, p.shockAmountIn, 0);
        }
        r.sqrtPriceAfter = _sqrtPrice(p.pool);

        pool.burn(p.tickLower, p.tickUpper, p.liquidity);
        (uint128 c0, uint128 c1) =
            pool.collect(address(this), p.tickLower, p.tickUpper, type(uint128).max, type(uint128).max);
        (r.returned0, r.returned1) = (c0, c1);
        r.hbarSpent = hbarBefore - address(this).balance;
    }

    function uniswapV3MintCallback(uint256 amount0Owed, uint256 amount1Owed, bytes calldata) external {
        if (msg.sender != activePool) revert NotActivePool();
        IConcentratedLiquidityPool pool = IConcentratedLiquidityPool(msg.sender);
        if (amount0Owed > 0) IERC20(pool.token0()).transfer(msg.sender, amount0Owed);
        if (amount1Owed > 0) IERC20(pool.token1()).transfer(msg.sender, amount1Owed);
    }

    function _sqrtPrice(address pool) private view returns (uint160 sqrtPriceX96) {
        (bool ok, bytes memory data) = pool.staticcall(abi.encodeWithSignature("slot0()"));
        if (ok && data.length >= 64) (sqrtPriceX96,) = abi.decode(data, (uint160, int24));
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
