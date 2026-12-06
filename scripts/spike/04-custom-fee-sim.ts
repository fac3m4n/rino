import { CustomFractionalFee, PrivateKey, TokenAssociateTransaction, TokenCreateTransaction, TransferTransaction } from "@hiero-ledger/sdk";
import { decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import { compile } from "../../src/lib/compile.ts";
import { MIRROR, execute, hashscanTx, operatorClient, operatorKey, requireEnv, setEnvValues, simulate, toAddress } from "../../src/lib/hedera.ts";

const client = operatorClient();
const operatorId = requireEnv("HEDERA_ACCOUNT_ID");
const harnessId = requireEnv("HARNESS_CONTRACT_ID");
const signerId = requireEnv("SIGNER_ACCOUNT_ID");
const signerKey = PrivateKey.fromStringECDSA(requireEnv("SIGNER_PRIVATE_KEY").replace(/^0x/, ""));
const { abi } = compile("contracts/ProbeHarness.sol", "ProbeHarness");

try {
  let tokenId = process.env.STICKY_TOKEN_ID;
  if (!tokenId) {
    const create = await new TokenCreateTransaction()
      .setTokenName("Rino Sticky (demo trap)")
      .setTokenSymbol("STICKY")
      .setDecimals(6)
      .setInitialSupply(1_000_000_000_000)
      .setTreasuryAccountId(operatorId)
      .setAdminKey(operatorKey().publicKey)
      .setFreezeKey(operatorKey().publicKey)
      .setCustomFees([new CustomFractionalFee().setNumerator(15).setDenominator(100).setFeeCollectorAccountId(operatorId)])
      .execute(client);
    tokenId = (await create.getReceipt(client)).tokenId!.toString();
    setEnvValues({ STICKY_TOKEN_ID: tokenId });
    console.log(`Created STICKY ${tokenId}: 15% fractional fee + freeze key (${hashscanTx(create.transactionId.toString())})`);

    const assocHarness = await execute(client, harnessId, encodeFunctionData({ abi, functionName: "associate", args: [[toAddress(tokenId)]] }), { gas: 8_000_000 });
    console.log(`Associated harness (${hashscanTx(assocHarness.txId)})`);

    const assocSigner = await (await new TokenAssociateTransaction().setAccountId(signerId).setTokenIds([tokenId]).freezeWith(client).sign(signerKey)).execute(client);
    await assocSigner.getReceipt(client);
    console.log(`Associated signer ${signerId} (${hashscanTx(assocSigner.transactionId.toString())})`);

    const fund = await new TransferTransaction().addTokenTransfer(tokenId, operatorId, -1_000_000_000).addTokenTransfer(tokenId, harnessId, 1_000_000_000).execute(client);
    await fund.getReceipt(client);
    console.log(`Sent 1,000 STICKY to the harness (${hashscanTx(fund.transactionId.toString())})`);
  }

  const { evm_address: signerEvm } = (await (await fetch(`${MIRROR}/api/v1/accounts/${signerId}`)).json()) as { evm_address: Hex };
  const amount = 100_000_000n;
  const sim = await simulate({
    from: toAddress(operatorId),
    to: toAddress(harnessId),
    data: encodeFunctionData({ abi, functionName: "probeTransfer", args: [toAddress(tokenId), signerEvm, amount] }),
    gas: 15_000_000,
  });
  if (!sim.ok) {
    console.log(`Simulated transfer failed: HTTP ${sim.status} ${sim.error.slice(0, 300)}`);
  } else {
    const [sent, received] = decodeFunctionResult({ abi, functionName: "probeTransfer", data: sim.result }) as readonly bigint[];
    console.log(`Simulated 100 STICKY transfer: sender debited ${Number(sent) / 1e6}, recipient credited ${Number(received) / 1e6}`);
    console.log(received < amount ? `=> simulation APPLIES the custom fee (${(Number(amount - received) / Number(amount)) * 100}% taken)` : "=> simulation does NOT reflect the custom fee");
  }
} finally {
  client.close();
}
