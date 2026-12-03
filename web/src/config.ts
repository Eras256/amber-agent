// Page config, read from Vite env vars at build time. The page is read-only:
// it needs no key and no wallet, only where to read the topic from.

export type Network = "testnet" | "mainnet";

export const MIRROR_NODES: Record<Network, string> = {
  testnet: "https://testnet.mirrornode.hedera.com",
  mainnet: "https://mainnet-public.mirrornode.hedera.com",
};

export type PageConfig = {
  network: Network;
  mirror: string;
  /** null = no topic yet: the dev build shows generated fixtures instead. */
  topicId: string | null;
  /** The agent's Hedera account; messages paid by anyone else are flagged. */
  agentAccount: string | null;
};

const ENTITY_ID = /^0\.0\.\d+$/;

export function readConfig(env: Record<string, string | boolean | undefined>): PageConfig {
  const network = String(env.VITE_AMBER_NETWORK ?? "testnet").trim() || "testnet";
  if (network !== "testnet" && network !== "mainnet") {
    throw new Error(`VITE_AMBER_NETWORK must be testnet or mainnet (got ${network})`);
  }
  return {
    network,
    mirror: MIRROR_NODES[network],
    topicId: entityId(env.VITE_AMBER_TOPIC_ID, "VITE_AMBER_TOPIC_ID"),
    agentAccount: entityId(env.VITE_AMBER_AGENT_ACCOUNT, "VITE_AMBER_AGENT_ACCOUNT"),
  };
}

function entityId(value: string | boolean | undefined, name: string): string | null {
  const v = String(value ?? "").trim();
  if (!v) return null;
  if (!ENTITY_ID.test(v)) throw new Error(`${name} must look like 0.0.12345 (got ${v})`);
  return v;
}

export function hashscanTopicUrl(network: Network, topicId: string): string {
  return `https://hashscan.io/${network}/topic/${encodeURIComponent(topicId)}`;
}

/**
 * One HCS message, opened on HashScan as the transaction that submitted it.
 * For a chunked message pass the first chunk's consensus_timestamp (s.n).
 * HashScan has no /topic/{id}/message/{seq} page (it answers "Page Not
 * Found"), so the link goes through /transaction/{consensus timestamp},
 * which shows the topic, the payer and a Message tab.
 */
export function hashscanMessageUrl(network: Network, consensusTimestamp: string): string {
  if (!/^\d+\.\d{1,9}$/.test(consensusTimestamp)) {
    throw new Error(`not a consensus timestamp: ${consensusTimestamp}`);
  }
  return `https://hashscan.io/${network}/transaction/${consensusTimestamp}`;
}

/** A Hedera account (0.0.N), e.g. the seller an x402 data purchase paid. */
export function hashscanAccountUrl(network: Network, accountId: string): string {
  if (!ENTITY_ID.test(accountId)) throw new Error(`not an account id: ${accountId}`);
  return `https://hashscan.io/${network}/account/${accountId}`;
}

/** A Hedera schedule (0.0.N), for WAIT receipts whose transaction is held in a schedule. */
export function hashscanScheduleUrl(network: Network, scheduleId: string): string {
  if (!ENTITY_ID.test(scheduleId)) throw new Error(`not a schedule id: ${scheduleId}`);
  return `https://hashscan.io/${network}/schedule/${scheduleId}`;
}

/** A Hedera transaction, by transaction id (0.0.x@s.n). */
export function hashscanTransactionUrl(network: Network, transactionId: string): string {
  return `https://hashscan.io/${network}/transaction/${encodeURIComponent(transactionId)}`;
}
