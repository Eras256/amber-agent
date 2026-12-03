import { AccountId, Client, PrivateKey } from "@hiero-ledger/sdk";

export type Network = "testnet" | "mainnet";

export type Operator = {
  accountId: AccountId;
  key: PrivateKey;
  /** EVM address of the operator key, 0x-prefixed; used as `intent.from` in receipts. */
  evmAddress: string;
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
  const privateKey = PrivateKey.fromStringECDSA(key.replace(/^0x/, ""));
  return {
    accountId: AccountId.fromString(id),
    key: privateKey,
    evmAddress: `0x${privateKey.publicKey.toEvmAddress()}`,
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
