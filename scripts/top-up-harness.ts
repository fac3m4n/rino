import { TransferTransaction } from "@hiero-ledger/sdk";
import { encodeFunctionData, encodePacked, parseAbi, type Abi } from "viem";
import { POOL, SAUCERSWAP, TOKENS } from "../src/config.ts";
import { execute, hashscanTx, operatorClient, requireEnv, toAddress } from "../src/lib/hedera.ts";
import harnessAbi from "../src/risk/probe-harness.abi.json" with { type: "json" };

// Usage: node scripts/top-up-harness.ts [whbar=50] [swapToUsdc=10]
const wrapHbar = Number(process.argv[2] ?? 50);
const swapWhbar = Number(process.argv[3] ?? 10);
const client = operatorClient();
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
const harnessId = requireEnv("HARNESS_CONTRACT_ID");

try {
  const wrap = await execute(client, SAUCERSWAP.whbarContract, encodeFunctionData({ abi: parseAbi(["function deposit() payable"]), functionName: "deposit" }), { gas: 300_000, payableHbar: wrapHbar });
  console.log(`Wrapped ${wrapHbar} HBAR (${hashscanTx(wrap.txId)})`);

  const units = wrapHbar * 10 ** TOKENS.WHBAR.decimals;
  const send = await new TransferTransaction().addTokenTransfer(TOKENS.WHBAR.id, operatorId, -units).addTokenTransfer(TOKENS.WHBAR.id, harnessId, units).execute(client);
  await send.getReceipt(client);
  console.log(`Sent ${wrapHbar} WHBAR to ${harnessId} (${hashscanTx(send.transactionId.toString())})`);

  if (swapWhbar > 0) {
    const path = encodePacked(["address", "uint24", "address"], [toAddress(TOKENS.WHBAR.id), POOL.fee, toAddress(TOKENS.USDC.id)]);
    const amountIn = BigInt(swapWhbar * 10 ** TOKENS.WHBAR.decimals);
    const swap = await execute(
      client,
      harnessId,
      encodeFunctionData({ abi: harnessAbi as Abi, functionName: "swapExactIn", args: [toAddress(SAUCERSWAP.routerV2), path, toAddress(TOKENS.WHBAR.id), amountIn, 0n] }),
      { gas: 1_500_000 },
    );
    console.log(`Harness swapped ${swapWhbar} WHBAR -> ${Number(BigInt(swap.result)) / 1e6} USDC (${hashscanTx(swap.txId)})`);
  }
} finally {
  client.close();
}
