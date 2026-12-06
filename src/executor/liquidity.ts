import { AccountAllowanceApproveTransaction, ContractExecuteTransaction, Hbar, type Client } from "@hiero-ledger/sdk";
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { POOL, SAUCERSWAP, TOKENS } from "../config.ts";
import { mirror, requireEnv, simulate, toAddress } from "../lib/hedera.ts";
import { rangeTicks } from "../risk/lp-math.ts";
import type { Proposal } from "../risk/types.ts";
import { pullFromVault, returnToVault, type Step } from "./swap.ts";

const npmAbi = parseAbi([
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenSN, uint128 liquidity, uint256 amount0, uint256 amount1)",
  "function refundETH() payable",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);
const factoryAbi = parseAbi(["function mintFee() view returns (uint256)"]);

async function mintFeeTinybar(): Promise<bigint> {
  const sim = await simulate({ to: toAddress(SAUCERSWAP.factoryV2), data: encodeFunctionData({ abi: factoryAbi, functionName: "mintFee" }) });
  if (!sim.ok) throw new Error("mintFee read failed");
  const { current_rate } = await mirror<{ current_rate: { cent_equivalent: number; hbar_equivalent: number } }>("/api/v1/network/exchangerate");
  // The pool keeps any overpayment, so send the fee plus a tiny margin for exchange-rate rounding.
  return (BigInt(sim.result) * BigInt(current_rate.hbar_equivalent)) / BigInt(current_rate.cent_equivalent) + 100_000n;
}

async function currentTick(): Promise<number> {
  const s = await simulate({ to: POOL.address, data: "0x3850c7bd" });
  if (!s.ok) throw new Error("Pool read failed");
  return Number(BigInt.asIntN(24, BigInt(`0x${s.result.slice(66, 130)}`)));
}

/**
 * Small-move liquidity: pull HBAR and USDC from the vault, mint a WHBAR/USDC position through SaucerSwap's
 * position manager (HBAR is paid natively and wrapped by the manager), then return leftovers to the vault.
 * The LP NFT stays with the operating account. The NFT mint can't be simulated by the mirror node, so this
 * path relies on the Risk agent's pool-level add-then-remove rehearsal instead of an exact-call simulation.
 */
export async function executeAddLiquidity(client: Client, p: Extract<Proposal, { kind: "add_liquidity" }>): Promise<{ steps: Step[]; tokenSN: string; deposited: [string, string]; mintFee: string }> {
  const operating = requireEnv("OPERATING_ACCOUNT_ID");
  const amountHbar = BigInt(p.amountHbar);
  const amountUsdc = BigInt(p.amountUsdc);
  const fee = await mintFeeTinybar();
  const steps: Step[] = [
    { step: "pull_hbar_from_vault", txId: await pullFromVault(client, TOKENS.WHBAR.id, amountHbar + fee) },
    { step: "pull_usdc_from_vault", txId: await pullFromVault(client, TOKENS.USDC.id, amountUsdc) },
  ];

  try {
    const approve = await new AccountAllowanceApproveTransaction().approveTokenAllowance(TOKENS.USDC.id, operating, SAUCERSWAP.positionManager, amountUsdc).execute(client);
    await approve.getReceipt(client);
    steps.push({ step: "approve_position_manager", txId: approve.transactionId.toString() });

    const evm = (await mirror<{ evm_address: Hex }>(`/api/v1/accounts/${operating}`)).evm_address;
    const { tickLower, tickUpper } = rangeTicks(await currentTick(), p.rangePct, POOL.tickSpacing);
    // token0 = USDC, token1 = WHBAR. Minimums stay 0: the manager uses only the ratio it needs, so per-side
    // minimums would reject ordinary mints. Price safety comes from the Risk agent's checks moments earlier.
    const mint = encodeFunctionData({
      abi: npmAbi,
      functionName: "mint",
      args: [{
        token0: toAddress(TOKENS.USDC.id),
        token1: toAddress(TOKENS.WHBAR.id),
        fee: POOL.fee,
        tickLower,
        tickUpper,
        amount0Desired: amountUsdc,
        amount1Desired: amountHbar,
        amount0Min: 0n,
        amount1Min: 0n,
        recipient: evm,
        deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
      }],
    });
    const data = encodeFunctionData({ abi: npmAbi, functionName: "multicall", args: [[mint, encodeFunctionData({ abi: npmAbi, functionName: "refundETH" })]] });
    const response = await new ContractExecuteTransaction()
      .setContractId(SAUCERSWAP.positionManager)
      .setGas(1_500_000)
      .setPayableAmount(Hbar.fromTinybars((amountHbar + fee).toString()))
      .setFunctionParameters(Buffer.from(data.slice(2), "hex"))
      .execute(client);
    const record = await response.getRecord(client);
    steps.push({ step: "mint_position", txId: response.transactionId.toString() });

    const bytes = `0x${Buffer.from(record.contractFunctionResult?.bytes ?? []).toString("hex")}` as Hex;
    const results = decodeFunctionResult({ abi: npmAbi, functionName: "multicall", data: bytes });
    const [tokenSN, , used0, used1] = decodeFunctionResult({ abi: npmAbi, functionName: "mint", data: results[0] });

    const leftoverUsdc = amountUsdc - used0;
    if (leftoverUsdc > 0n) steps.push({ step: "return_unused_usdc", txId: await returnToVault(client, TOKENS.USDC.id, leftoverUsdc) });
    // refundETH sent unused HBAR back to the operating account; return it to the vault too.
    const leftoverHbar = amountHbar - used1;
    if (leftoverHbar > 0n) steps.push({ step: "return_unused_hbar", txId: await returnToVault(client, TOKENS.WHBAR.id, leftoverHbar) });
    return { steps, tokenSN: tokenSN.toString(), deposited: [used0.toString(), used1.toString()], mintFee: fee.toString() };
  } catch (err) {
    steps.push({ step: "return_usdc_after_failure", txId: await returnToVault(client, TOKENS.USDC.id, amountUsdc) });
    steps.push({ step: "return_hbar_after_failure", txId: await returnToVault(client, TOKENS.WHBAR.id, amountHbar) });
    throw Object.assign(err as Error, { steps });
  }
}
