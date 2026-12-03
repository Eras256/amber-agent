import { AccountId, Client, PrivateKey } from "@hiero-ledger/sdk";
import { Wallet } from "ethers";

export type Network = "testnet" | "mainnet";

export type Operator = {
  accountId: AccountId;
  key: PrivateKey;
  /** EVM address of the operator key, 0x-prefixed; used as `intent.from` in receipts. */
  evmAddress: string;
  /** EIP-191 signer for receipts, built from the same normalized key. */
  receiptSigner: Wallet;
};

/** CAIP-2 id of the Hedera EVM network, used in receipts. Testnet chain id 296 (0x128). */
export function caip2(network: Network): string {
  return network === "testnet" ? "eip155:296" : "eip155:295";
}

export function operatorFromEnv(env: NodeJS.ProcessEnv = process.env): Operator {
  const id = env.HEDERA_OPERATOR_ID;
  const key = env.HEDERA_OPERATOR_KEY;
  if (!id || !key) {
    throw new Error("HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY must be set (see .env.example)");
  }
  // Accept the key with or without 0x; both the Hedera key and the receipt
  // signer come from this one normalized value.
  const hex = key.replace(/^0x/, "");
  const privateKey = PrivateKey.fromStringECDSA(hex);
  return {
    accountId: AccountId.fromString(id),
    key: privateKey,
    evmAddress: `0x${privateKey.publicKey.toEvmAddress()}`,
    receiptSigner: new Wallet(`0x${hex}`),
  };
}

export function makeClient(network: Network, operator: Operator): Client {
  const client = network === "testnet" ? Client.forTestnet() : Client.forMainnet();
  return client.setOperator(operator.accountId, operator.key);
}

export function mirrorBase(network: Network): string {
  return network === "testnet"
    ? "https://testnet.mirrornode.hedera.com"
    : "https://mainnet-public.mirrornode.hedera.com";
}

export function hashscan(network: Network, path: string): string {
  return `https://hashscan.io/${network}/${path}`;
}
