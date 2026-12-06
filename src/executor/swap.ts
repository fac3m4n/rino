import { createHash } from "node:crypto";
import { AccountAllowanceApproveTransaction, ContractExecuteTransaction, Hbar, TransferTransaction, type Client } from "@hiero-ledger/sdk";
import { decodeFunctionResult, encodeFunctionData, encodePacked, parseAbi, type Hex } from "viem";
import { POOL, SAUCERSWAP, TOKENS } from "../config.ts";
import { mirror, requireEnv, simulate, toAddress } from "../lib/hedera.ts";
import type { Proposal } from "../risk/types.ts";
import { resolveToken } from "../risk/tokens.ts";

const routerAbi = parseAbi([
  "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function refundETH() payable",
  "function unwrapWHBAR(uint256 amountMinimum, address recipient) payable",
]);
const quoterAbi = parseAbi([
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);

export const SLIPPAGE_BPS = 50n;

export type PreparedCall = { to: Hex; contractId: string; data: Hex; value: bigint; gas: number; expectedOut: bigint; minOut: bigint; callHash: string };
export type Step = { step: string; txId: string };

export function callHash(call: { to: Hex; data: Hex; value: bigint }): string {
  return createHash("sha256").update(`${call.to.toLowerCase()}|${call.value}|${call.data.toLowerCase()}`).digest("hex");
}

async function evmAddress(accountId: string): Promise<Hex> {
  return (await mirror<{ evm_address: Hex }>(`/api/v1/accounts/${accountId}`)).evm_address;
}

/** Builds the exact SaucerSwap V2 router call, then simulates it from the operating account. */
export async function prepareSwap(p: Extract<Proposal, { kind: "swap" }>): Promise<PreparedCall> {
  const tokenIn = resolveToken(p.tokenIn);
  const tokenOut = resolveToken(p.tokenOut);
  const amountIn = BigInt(p.amountIn);
  const hbarIn = tokenIn === TOKENS.WHBAR.id;
  const hbarOut = tokenOut === TOKENS.WHBAR.id;
  if (!hbarIn && !hbarOut) throw new Error("Executor only swaps between HBAR and allowlisted tokens");

  const operatingEvm = await evmAddress(requireEnv("OPERATING_ACCOUNT_ID"));
  const router = toAddress(SAUCERSWAP.routerV2);
  const path = encodePacked(["address", "uint24", "address"], [toAddress(tokenIn), POOL.fee, toAddress(tokenOut)]);

  const quoted = await simulate({ to: toAddress(SAUCERSWAP.quoterV2), data: encodeFunctionData({ abi: quoterAbi, functionName: "quoteExactInput", args: [path, amountIn] }) });
  if (!quoted.ok) throw new Error(`Fresh quote failed: ${quoted.error.slice(0, 200)}`);
  const expectedOut = decodeFunctionResult({ abi: quoterAbi, functionName: "quoteExactInput", data: quoted.result })[0];
  const minOut = (expectedOut * (10_000n - SLIPPAGE_BPS)) / 10_000n;

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  // HBAR in: pay native HBAR and refund any excess. HBAR out: the router receives WHBAR and unwraps to us.
  const swap = encodeFunctionData({
    abi: routerAbi,
    functionName: "exactInput",
    args: [{ path, recipient: hbarOut ? router : operatingEvm, deadline, amountIn, amountOutMinimum: minOut }],
  });
  const tail = hbarIn
    ? encodeFunctionData({ abi: routerAbi, functionName: "refundETH" })
    : encodeFunctionData({ abi: routerAbi, functionName: "unwrapWHBAR", args: [minOut, operatingEvm] });
  const data = encodeFunctionData({ abi: routerAbi, functionName: "multicall", args: [[swap, tail]] });
  const value = hbarIn ? amountIn : 0n;

  const sim = await simulate({ from: operatingEvm, to: router, data, value, gas: 3_000_000 });
  if (!sim.ok) throw new Error(`Exact-call simulation from the operating account failed: ${sim.error.slice(0, 300)}`);
  const estimate = await simulate({ from: operatingEvm, to: router, data, value, estimate: true });
  const gas = estimate.ok ? Math.max(400_000, Math.ceil(Number(BigInt(estimate.result)) * 1.3)) : 1_500_000;

  return { to: router, contractId: SAUCERSWAP.routerV2, data, value, gas, expectedOut, minOut, callHash: callHash({ to: router, data, value }) };
}

/** Refuses to send anything other than the call that was simulated. */
export async function executePrepared(client: Client, call: PreparedCall, simulatedHash: string): Promise<{ txId: string; amountOut: bigint }> {
  if (callHash(call) !== simulatedHash) throw new Error("Call differs from the simulated call; refusing to execute");
  const response = await new ContractExecuteTransaction()
    .setContractId(call.contractId)
    .setGas(call.gas)
    .setPayableAmount(Hbar.fromTinybars(call.value.toString()))
    .setFunctionParameters(Buffer.from(call.data.slice(2), "hex"))
    .execute(client);
  const record = await response.getRecord(client);
  const bytes = `0x${Buffer.from(record.contractFunctionResult?.bytes ?? []).toString("hex")}` as Hex;
  // Single-output functions decode to the value itself: multicall -> bytes[], exactInput -> amountOut.
  const results = decodeFunctionResult({ abi: routerAbi, functionName: "multicall", data: bytes });
  const amountOut = decodeFunctionResult({ abi: routerAbi, functionName: "exactInput", data: results[0] });
  return { txId: response.transactionId.toString(), amountOut };
}

/** Moves HBAR (tokenId = WHBAR id) or an HTS token from the vault using the agent's allowance. */
export async function pullFromVault(client: Client, tokenId: string, amount: bigint): Promise<string> {
  const vault = requireEnv("VAULT_ACCOUNT_ID");
  const operating = requireEnv("OPERATING_ACCOUNT_ID");
  const tx = new TransferTransaction();
  if (tokenId === TOKENS.WHBAR.id) tx.addApprovedHbarTransfer(vault, Hbar.fromTinybars(`-${amount}`)).addHbarTransfer(operating, Hbar.fromTinybars(amount.toString()));
  else tx.addApprovedTokenTransfer(tokenId, vault, -amount).addTokenTransfer(tokenId, operating, amount);
  const response = await tx.execute(client);
  await response.getReceipt(client);
  return response.transactionId.toString();
}

export async function returnToVault(client: Client, tokenId: string, amount: bigint): Promise<string> {
  const vault = requireEnv("VAULT_ACCOUNT_ID");
  const operating = requireEnv("OPERATING_ACCOUNT_ID");
  const tx = new TransferTransaction();
  if (tokenId === TOKENS.WHBAR.id) tx.addHbarTransfer(operating, Hbar.fromTinybars(`-${amount}`)).addHbarTransfer(vault, Hbar.fromTinybars(amount.toString()));
  else tx.addTokenTransfer(tokenId, operating, -amount).addTokenTransfer(tokenId, vault, amount);
  const response = await tx.execute(client);
  await response.getReceipt(client);
  return response.transactionId.toString();
}

export async function approveRouter(client: Client, tokenId: string, amount: bigint): Promise<string> {
  const response = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(tokenId, requireEnv("OPERATING_ACCOUNT_ID"), SAUCERSWAP.routerV2, amount)
    .execute(client);
  await response.getReceipt(client);
  return response.transactionId.toString();
}

/**
 * Small-move swap: pull from the vault, simulate the exact call from the operating account, execute it,
 * and send the proceeds back to the vault. Pulled funds are returned if the simulation fails.
 */
export async function executeSmallSwap(
  client: Client,
  p: Extract<Proposal, { kind: "swap" }>,
  opts: { fundedBySchedule?: boolean } = {},
): Promise<{ steps: Step[]; amountIn: string; amountOut: string; expectedOut: string; callHash: string }> {
  const tokenIn = resolveToken(p.tokenIn);
  const tokenOut = resolveToken(p.tokenOut);
  const amountIn = BigInt(p.amountIn);
  // A co-signed schedule has already moved the funds into the operating account.
  const steps: Step[] = opts.fundedBySchedule ? [] : [{ step: "pull_from_vault", txId: await pullFromVault(client, tokenIn, amountIn) }];

  try {
    if (tokenIn !== TOKENS.WHBAR.id) steps.push({ step: "approve_router", txId: await approveRouter(client, tokenIn, amountIn) });
    // The mirror node lags consensus by a few seconds; the simulation must see the pulled funds.
    await new Promise((r) => setTimeout(r, 5000));
    const call = await prepareSwap(p);
    const { txId, amountOut } = await executePrepared(client, call, call.callHash);
    steps.push({ step: "swap", txId });
    steps.push({ step: "return_proceeds", txId: await returnToVault(client, tokenOut, amountOut) });
    return { steps, amountIn: amountIn.toString(), amountOut: amountOut.toString(), expectedOut: call.expectedOut.toString(), callHash: call.callHash };
  } catch (err) {
    steps.push({ step: "return_input_after_failure", txId: await returnToVault(client, tokenIn, amountIn) });
    throw Object.assign(err as Error, { steps });
  }
}
