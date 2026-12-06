import { ContractCreateFlow, TransferTransaction } from "@hiero-ledger/sdk";
import { encodeFunctionData, encodePacked, parseAbi } from "viem";
import { compile } from "../../src/lib/compile.ts";
import { SAUCERSWAP, execute, hashscanTx, mirror, operatorClient, requireEnv, setEnvValues, toAddress } from "../../src/lib/hedera.ts";

const USDC = "0.0.5449";
const WHBAR_TO_HARNESS = 20;
const WHBAR_TO_SWAP = 5;

const client = operatorClient();
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");

try {
  let harnessId = process.env.HARNESS_CONTRACT_ID;
  const { abi, bytecode } = compile("contracts/ProbeHarness.sol", "ProbeHarness");

  if (!harnessId) {
    const response = await new ContractCreateFlow().setBytecode(bytecode.slice(2)).setGas(1_500_000).execute(client);
    harnessId = (await response.getReceipt(client)).contractId!.toString();
    setEnvValues({ HARNESS_CONTRACT_ID: harnessId });
    console.log(`Deployed ProbeHarness ${harnessId} (${hashscanTx(response.transactionId.toString())})`);
  } else {
    console.log(`Using existing ProbeHarness ${harnessId}`);
  }

  const associated = await mirror<{ tokens: { token_id: string }[] }>(`/api/v1/accounts/${harnessId}/tokens`);
  const missing = [SAUCERSWAP.whbarToken, USDC].filter((t) => !associated.tokens.some((a) => a.token_id === t));
  if (missing.length) {
    // HTS calls from contracts are billed in gas at the USD-priced HAPI fee, so associations need millions of gas.
    const assoc = await execute(client, harnessId, encodeFunctionData({ abi, functionName: "associate", args: [missing.map(toAddress)] }), {
      gas: 8_000_000,
    });
    console.log(`Associated ${missing.join(", ")} (${hashscanTx(assoc.txId)})`);
  }

  const wrap = await execute(client, SAUCERSWAP.whbarContract, encodeFunctionData({ abi: parseAbi(["function deposit() payable"]), functionName: "deposit" }), {
    gas: 300_000,
    payableHbar: WHBAR_TO_HARNESS + 5,
  });
  console.log(`Wrapped ${WHBAR_TO_HARNESS + 5} HBAR into WHBAR (${hashscanTx(wrap.txId)})`);

  const fund = await new TransferTransaction()
    .addTokenTransfer(SAUCERSWAP.whbarToken, operatorId, -WHBAR_TO_HARNESS * 1e8)
    .addTokenTransfer(SAUCERSWAP.whbarToken, harnessId, WHBAR_TO_HARNESS * 1e8)
    .execute(client);
  await fund.getReceipt(client);
  console.log(`Sent ${WHBAR_TO_HARNESS} WHBAR to the harness (${hashscanTx(fund.transactionId.toString())})`);

  const path = encodePacked(["address", "uint24", "address"], [toAddress(SAUCERSWAP.whbarToken), 3000, toAddress(USDC)]);
  const swap = await execute(
    client,
    harnessId,
    encodeFunctionData({
      abi,
      functionName: "swapExactIn",
      args: [toAddress(SAUCERSWAP.routerV2), path, toAddress(SAUCERSWAP.whbarToken), BigInt(WHBAR_TO_SWAP * 1e8), 0n],
    }),
    { gas: 1_500_000 },
  );
  console.log(`Real swap ${WHBAR_TO_SWAP} WHBAR -> ${Number(BigInt(swap.result)) / 1e6} USDC (${hashscanTx(swap.txId)})`);
} finally {
  client.close();
}
