import { HederaAdapter, HederaChainDefinition, HederaProvider, hederaNamespace } from "@hashgraph/hedera-wallet-connect";
import { createAppKit } from "@reown/appkit";

/** HashPack (and other Hedera wallets) over WalletConnect, following Hedera's DvP reference app. */
export type Wallet = {
  open: () => Promise<void>;
  disconnect: () => Promise<void>;
  onAccount: (cb: (accountId: string | null) => void) => () => void;
  /** Signs and submits a frozen transaction built by the server; the wallet adds the user's signature. */
  signAndExecute: (accountId: string, transactionBase64: string) => Promise<{ transactionId: string }>;
};

const metadata = {
  name: "Rino",
  description: "AI treasury committee for Hedera DAOs",
  url: typeof window === "undefined" ? "http://localhost:5173" : window.location.origin,
  icons: [],
};

export async function createWallet(projectId: string): Promise<Wallet> {
  const provider = await HederaProvider.init({ projectId, metadata });
  const network = HederaChainDefinition.Native.Testnet;
  const appKit = createAppKit({
    adapters: [new HederaAdapter({ projectId, networks: [network], namespace: hederaNamespace })],
    universalProvider: provider,
    networks: [network],
    projectId,
    metadata,
    features: { analytics: false, email: false, socials: false },
  });

  const accountFromCaip = (caip?: string) => (caip?.startsWith("hedera:") ? caip.split(":")[2] ?? null : null);

  return {
    open: async () => {
      await appKit.open();
    },
    disconnect: () => appKit.disconnect(),
    onAccount: (cb) => appKit.subscribeAccount((state) => cb(state.isConnected ? accountFromCaip(state.caipAddress) : null)),
    signAndExecute: async (accountId, transactionBase64) => {
      // Sign with the HederaProvider instance, not appKit.getProvider().
      const result = await provider.hedera_signAndExecuteTransaction({ signerAccountId: `hedera:testnet:${accountId}`, transactionList: transactionBase64 });
      return { transactionId: String((result as { transactionId?: string }).transactionId ?? "") };
    },
  };
}
