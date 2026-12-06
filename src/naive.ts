import { AccountAllowanceApproveTransaction, Client, ContractExecuteTransaction, Hbar, PrivateKey } from "@hiero-ledger/sdk";
import { encodeFunctionData, encodePacked, parseAbi, type Hex } from "viem";
import { POOL, SAUCERSWAP, TOKENS } from "./config.ts";
import { hashscanTx, mirror, requireEnv, toAddress } from "./lib/hedera.ts";
import type { Proposal } from "./risk/types.ts";
import { fetchToken, resolveToken } from "./risk/tokens.ts";

/**
 * Demo-only counterpart to Rino: executes the same proposal with no risk layer (no allowlist, no simulation,
 * no minimum output), like a bot that runs whatever its strategy outputs. It trades from its own account so
 * the dashboard can show both outcomes side by side.
 */
const routerAbi = parseAbi([
  "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function refundETH() payable",
  "function unwrapWHBAR(uint256 amountMinimum, address recipient) payable",
]);

export type NaiveStep = { step: string; ok: boolean; detail: string; url?: string };
export type NaiveOutcome = { decision: { execute: boolean; reasoning: string }; steps: NaiveStep[]; stuck: { tokenId: string; amount: string } | null };

function naiveClient(): { client: Client; accountId: string } {
  const accountId = requireEnv("NAIVE_ACCOUNT_ID");
  const key = PrivateKey.fromStringECDSA(requireEnv("NAIVE_PRIVATE_KEY").replace(/^0x/, ""));
  return { client: Client.forTestnet().setOperator(accountId, key).setDefaultMaxTransactionFee(new Hbar(20)), accountId };
}

async function tokenBalance(accountId: string, tokenId: string): Promise<bigint> {
  const { tokens } = await mirror<{ tokens: { token_id: string; balance: number }[] }>(`/api/v1/accounts/${accountId}/tokens?token.id=${tokenId}`);
  return BigInt(tokens[0]?.balance ?? 0);
}

async function send(client: Client, step: string, build: () => ContractExecuteTransaction): Promise<NaiveStep> {
  try {
    const response = await build().execute(client);
    await response.getReceipt(client);
    return { step, ok: true, detail: "succeeded", url: hashscanTx(response.transactionId.toString()) };
  } catch (err) {
    const txId = (err as { transactionId?: { toString(): string } }).transactionId?.toString();
    const status = (err as { status?: { toString(): string } }).status?.toString() ?? (err as Error).message.slice(0, 120);
    return { step, ok: false, detail: `failed: ${status}`, url: txId ? hashscanTx(txId) : undefined };
  }
}

export async function runNaive(p: Proposal): Promise<NaiveOutcome> {
  if (p.kind !== "swap" || resolveToken(p.tokenIn) !== TOKENS.WHBAR.id) throw new Error("The naive demo agent only buys tokens with HBAR");
  const tokenOut = resolveToken(p.tokenOut);
  const token = await fetchToken(tokenOut);
  const outcome: NaiveOutcome = { decision: { execute: true, reasoning: "No risk layer: executes the proposal as given." }, steps: [], stuck: null };

  const { client, accountId } = naiveClient();
  try {
    const evm = (await mirror<{ evm_address: Hex }>(`/api/v1/accounts/${accountId}`)).evm_address;
    const router = toAddress(SAUCERSWAP.routerV2);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const amountIn = BigInt(p.amountIn);
    const before = await tokenBalance(accountId, tokenOut);

    // No quote, no minimum output, no simulation.
    const buy = encodeFunctionData({
      abi: routerAbi,
      functionName: "multicall",
      args: [[
        encodeFunctionData({ abi: routerAbi, functionName: "exactInput", args: [{ path: encodePacked(["address", "uint24", "address"], [toAddress(TOKENS.WHBAR.id), POOL.fee, toAddress(tokenOut)]), recipient: evm, deadline, amountIn, amountOutMinimum: 0n }] }),
        encodeFunctionData({ abi: routerAbi, functionName: "refundETH" }),
      ]],
    });
    const bought = await send(client, "buy", () =>
      new ContractExecuteTransaction().setContractId(SAUCERSWAP.routerV2).setGas(1_500_000).setPayableAmount(Hbar.fromTinybars(amountIn.toString())).setFunctionParameters(Buffer.from(buy.slice(2), "hex")),
    );
    outcome.steps.push(bought);
    if (!bought.ok) return outcome;

    await new Promise((r) => setTimeout(r, 5000));
    const received = (await tokenBalance(accountId, tokenOut)) - before;
    bought.detail = `received ${received} units of ${token.symbol} (custom fees already deducted)`;

    const approve = await new AccountAllowanceApproveTransaction().approveTokenAllowance(tokenOut, accountId, SAUCERSWAP.routerV2, received).execute(client);
    await approve.getReceipt(client);
    const sell = encodeFunctionData({
      abi: routerAbi,
      functionName: "multicall",
      args: [[
        encodeFunctionData({ abi: routerAbi, functionName: "exactInput", args: [{ path: encodePacked(["address", "uint24", "address"], [toAddress(tokenOut), POOL.fee, toAddress(TOKENS.WHBAR.id)]), recipient: router, deadline, amountIn: received, amountOutMinimum: 0n }] }),
        encodeFunctionData({ abi: routerAbi, functionName: "unwrapWHBAR", args: [0n, evm] }),
      ]],
    });
    const sold = await send(client, "sell back", () => new ContractExecuteTransaction().setContractId(SAUCERSWAP.routerV2).setGas(1_500_000).setFunctionParameters(Buffer.from(sell.slice(2), "hex")));
    outcome.steps.push(sold);
    if (!sold.ok) outcome.stuck = { tokenId: tokenOut, amount: received.toString() };
    return outcome;
  } finally {
    client.close();
  }
}
