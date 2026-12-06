import { AccountAllowanceApproveTransaction, TokenAssociateTransaction } from "@hiero-ledger/sdk";
import { decodeErrorResult, encodeFunctionData, parseAbi, type Hex } from "viem";
import { compile } from "../../src/lib/compile.ts";
import { BONZO, MIRROR, execute, hashscanTx, operatorClient, requireEnv, toAddress } from "../../src/lib/hedera.ts";

const USDC = "0.0.5449";
const AMOUNT = 1_000_000n;
const LENDING_POOL_ID = "0.0.4999355";

const client = operatorClient();
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
const { abi } = compile("contracts/ProbeHarness.sol", "ProbeHarness");

try {
  const held = (await (await fetch(`${MIRROR}/api/v1/accounts/${operatorId}/tokens?token.id=${USDC}`)).json()) as { tokens: unknown[] };
  if (!held.tokens.length) {
    const assoc = await new TokenAssociateTransaction().setAccountId(operatorId).setTokenIds([USDC]).execute(client);
    await assoc.getReceipt(client);
    console.log(`Associated operator with USDC (${hashscanTx(assoc.transactionId.toString())})`);
  }

  // Accounts with an ECDSA alias must be addressed by that alias on the EVM side (else INVALID_ALIAS_KEY).
  const { evm_address: operatorEvm } = (await (await fetch(`${MIRROR}/api/v1/accounts/${operatorId}`)).json()) as { evm_address: Hex };

  const sweep = await execute(client, requireEnv("HARNESS_CONTRACT_ID"), encodeFunctionData({ abi, functionName: "sweep", args: [toAddress(USDC), operatorEvm, AMOUNT] }), { gas: 1_000_000 });
  console.log(`Moved 1 USDC from harness to operator (${hashscanTx(sweep.txId)})`);

  const approve = await new AccountAllowanceApproveTransaction().approveTokenAllowance(USDC, operatorId, LENDING_POOL_ID, Number(AMOUNT)).execute(client);
  await approve.getReceipt(client);
  console.log(`Approved LendingPool for 1 USDC (${hashscanTx(approve.transactionId.toString())})`);

  const data = encodeFunctionData({
    abi: parseAbi(["function deposit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)"]),
    functionName: "deposit",
    args: [toAddress(USDC), AMOUNT, operatorEvm, 0],
  });
  try {
    const dep = await execute(client, LENDING_POOL_ID, data, { gas: 3_000_000 });
    console.log(`Real deposit succeeded (${hashscanTx(dep.txId)})`);
  } catch (err) {
    const txId = (err as { transactionId?: { toString(): string } }).transactionId?.toString();
    console.log(`Real deposit failed: ${(err as Error).message.split("\n")[0]}`);
    if (txId) {
      const [acct, rest] = txId.split("@");
      const r = (await (await fetch(`${MIRROR}/api/v1/contracts/results/${acct}-${rest.replace(".", "-")}`)).json()) as { error_message?: Hex };
      if (r.error_message && r.error_message !== "0x") {
        const reason = decodeErrorResult({ abi: [{ type: "error", name: "Error", inputs: [{ type: "string" }] }], data: r.error_message }).args[0];
        console.log(`  revert reason: ${reason} (${hashscanTx(txId)})`);
      }
    }
  }
} finally {
  client.close();
}
