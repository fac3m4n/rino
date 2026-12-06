import { AccountAllowanceApproveTransaction, TokenAssociateTransaction } from "@hiero-ledger/sdk";
import { encodeFunctionData, parseAbi, type Hex } from "viem";
import { SAUCERSWAP, TOKENS } from "../../src/config.ts";
import { execute, hashscanTx, mirror, operatorClient, requireEnv, simulate, toAddress } from "../../src/lib/hedera.ts";

/**
 * Demo fixture: a SaucerSwap V2 WHBAR/STICKY pool. STICKY charges a 15% fractional fee, so selling it into
 * the pool should revert (the pool receives less than it expects): you can buy it but you can't sell it.
 * Costs SaucerSwap's $10 pool creation fee (~200 testnet HBAR) plus ~20 HBAR of liquidity.
 */
const sticky = requireEnv("STICKY_TOKEN_ID");
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
const LIQUIDITY_WHBAR = 20n * 10n ** 8n;
const LIQUIDITY_STICKY = 200n * 10n ** 6n; // 1 WHBAR = 10 STICKY
const MIN_TICK = -887220;
const MAX_TICK = 887220;

const factoryAbi = parseAbi(["function poolCreateFee() view returns (uint256)", "function mintFee() view returns (uint256)", "function getPool(address, address, uint24) view returns (address)"]);
const npmAbi = parseAbi([
  "function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)",
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenSN, uint128 liquidity, uint256 amount0, uint256 amount1)",
  "function refundETH() payable",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);

async function feeHbar(fn: "poolCreateFee" | "mintFee"): Promise<number> {
  const s = await simulate({ to: toAddress(SAUCERSWAP.factoryV2), data: encodeFunctionData({ abi: factoryAbi, functionName: fn }) });
  if (!s.ok) throw new Error(`${fn} read failed`);
  const { current_rate } = await mirror<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>("/api/v1/network/exchangerate");
  return (Number(BigInt(s.result)) * current_rate.hbar_equivalent) / current_rate.cent_equivalent / 1e8;
}

const client = operatorClient();
try {
  const whbar = toAddress(TOKENS.WHBAR.id);
  const stickyAddr = toAddress(sticky);
  // token0 is the lower address: WHBAR (0.0.15058) < STICKY.
  const [token0, token1] = [whbar, stickyAddr];
  const operatorEvm = (await mirror<{ evm_address: Hex }>(`/api/v1/accounts/${operatorId}`)).evm_address;

  const { tokens } = await mirror<{ tokens: { token_id: string }[] }>(`/api/v1/accounts/${operatorId}/tokens?limit=100`);
  if (!tokens.some((t) => t.token_id === SAUCERSWAP.lpNftToken)) {
    const assoc = await new TokenAssociateTransaction().setAccountId(operatorId).setTokenIds([SAUCERSWAP.lpNftToken]).execute(client);
    await assoc.getReceipt(client);
    console.log(`Associated operator with the LP NFT (${hashscanTx(assoc.transactionId.toString())})`);
  }

  const existing = await simulate({ to: toAddress(SAUCERSWAP.factoryV2), data: encodeFunctionData({ abi: factoryAbi, functionName: "getPool", args: [token0, token1, 3000] }) });
  if (existing.ok && /^0x0*$/.test(existing.result)) {
    const fee = await feeHbar("poolCreateFee");
    const sqrtPriceX96 = BigInt(Math.floor(Math.sqrt(10 * 10 ** (6 - 8)) * 2 ** 96));
    const created = await execute(client, SAUCERSWAP.positionManager, encodeFunctionData({ abi: npmAbi, functionName: "createAndInitializePoolIfNecessary", args: [token0, token1, 3000, sqrtPriceX96] }), {
      gas: 6_000_000,
      payableHbar: Math.ceil(fee * 1.01 * 1e4) / 1e4,
    });
    console.log(`Created WHBAR/STICKY 0.3% pool, fee ≈ ${fee.toFixed(2)} HBAR (${hashscanTx(created.txId)})`);
  } else {
    console.log("WHBAR/STICKY pool already exists");
  }

  const wrap = await execute(client, SAUCERSWAP.whbarContract, encodeFunctionData({ abi: parseAbi(["function deposit() payable"]), functionName: "deposit" }), { gas: 300_000, payableHbar: Number(LIQUIDITY_WHBAR) / 1e8 });
  console.log(`Wrapped ${Number(LIQUIDITY_WHBAR) / 1e8} HBAR (${hashscanTx(wrap.txId)})`);

  const approve = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(TOKENS.WHBAR.id, operatorId, SAUCERSWAP.positionManager, LIQUIDITY_WHBAR)
    .approveTokenAllowance(sticky, operatorId, SAUCERSWAP.positionManager, LIQUIDITY_STICKY)
    .execute(client);
  await approve.getReceipt(client);
  console.log(`Approved the position manager (${hashscanTx(approve.transactionId.toString())})`);

  const mintFee = await feeHbar("mintFee");
  const mint = encodeFunctionData({
    abi: npmAbi,
    functionName: "mint",
    args: [{ token0, token1, fee: 3000, tickLower: MIN_TICK, tickUpper: MAX_TICK, amount0Desired: LIQUIDITY_WHBAR, amount1Desired: LIQUIDITY_STICKY, amount0Min: 0n, amount1Min: 0n, recipient: operatorEvm, deadline: BigInt(Math.floor(Date.now() / 1000) + 600) }],
  });
  const refund = encodeFunctionData({ abi: npmAbi, functionName: "refundETH" });
  const minted = await execute(client, SAUCERSWAP.positionManager, encodeFunctionData({ abi: npmAbi, functionName: "multicall", args: [[mint, refund]] }), {
    gas: 3_000_000,
    payableHbar: Math.ceil(mintFee * 1.01 * 1e4) / 1e4,
  });
  console.log(`Added full-range liquidity: 20 WHBAR + 200 STICKY (${hashscanTx(minted.txId)})`);
} finally {
  client.close();
}
