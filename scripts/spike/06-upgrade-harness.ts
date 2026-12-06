import { ContractCreateFlow, TransferTransaction } from "@hiero-ledger/sdk";
import { encodeFunctionData, type Hex } from "viem";
import { compile } from "../../src/lib/compile.ts";
import { SAUCERSWAP, execute, hashscanTx, mirror, operatorClient, requireEnv, setEnvValues, toAddress } from "../../src/lib/hedera.ts";

const USDC = "0.0.5449";

const client = operatorClient();
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
const oldHarness = requireEnv("HARNESS_CONTRACT_ID");
const sticky = requireEnv("STICKY_TOKEN_ID");
const { abi, bytecode } = compile("contracts/ProbeHarness.sol", "ProbeHarness");

try {
  const response = await new ContractCreateFlow().setBytecode(bytecode.slice(2)).setGas(2_500_000).execute(client);
  const harnessId = (await response.getReceipt(client)).contractId!.toString();
  console.log(`Deployed ProbeHarness v2 ${harnessId} (${hashscanTx(response.transactionId.toString())})`);

  // HTS associations from a contract cost ~4M gas each; two per call stays under the 15M cap.
  for (const batch of [[SAUCERSWAP.whbarToken, USDC], [sticky]]) {
    const tx = await execute(client, harnessId, encodeFunctionData({ abi, functionName: "associate", args: [batch.map(toAddress)] }), { gas: 10_000_000 });
    console.log(`Associated ${batch.join(", ")} (${hashscanTx(tx.txId)})`);
  }

  const { evm_address: operatorEvm } = await mirror<{ evm_address: Hex }>(`/api/v1/accounts/${operatorId}`);
  const { tokens } = await mirror<{ tokens: { token_id: string; balance: number }[] }>(`/api/v1/accounts/${oldHarness}/tokens`);
  for (const { token_id, balance } of tokens.filter((t) => t.balance > 0)) {
    const sweep = await execute(client, oldHarness, encodeFunctionData({ abi, functionName: "sweep", args: [toAddress(token_id), operatorEvm, BigInt(balance)] }));
    const move = await new TransferTransaction().addTokenTransfer(token_id, operatorId, -balance).addTokenTransfer(token_id, harnessId, balance).execute(client);
    await move.getReceipt(client);
    console.log(`Moved ${balance} of ${token_id} from ${oldHarness} to ${harnessId} (${hashscanTx(sweep.txId)}, ${hashscanTx(move.transactionId.toString())})`);
  }

  setEnvValues({ HARNESS_CONTRACT_ID: harnessId });
  console.log(`HARNESS_CONTRACT_ID -> ${harnessId}`);
} finally {
  client.close();
}
