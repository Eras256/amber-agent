import {
  type Client,
  type PrivateKey,
  TopicCreateTransaction,
  TopicId,
  TopicMessageSubmitTransaction,
} from "@hiero-ledger/sdk";
import type { DecisionReceipt } from "../receipt/receipt.js";

export const TOPIC_MEMO = "Amber decision receipts v1";

/**
 * Creates the receipts topic.
 *
 * - submitKey = the agent key: only the agent can write receipts.
 * - no adminKey on purpose: nobody (not even us) can update or delete the
 *   topic, so the receipt log cannot be rewritten.
 */
export async function createReceiptsTopic(client: Client, submitKey: PrivateKey): Promise<TopicId> {
  const tx = await new TopicCreateTransaction()
    .setTopicMemo(TOPIC_MEMO)
    .setSubmitKey(submitKey.publicKey)
    .execute(client);
  const receipt = await tx.getReceipt(client);
  if (!receipt.topicId) throw new Error("topic create returned no topicId");
  return receipt.topicId;
}

export type Published = {
  topicId: string;
  sequenceNumber: number;
  transactionId: string;
  /** seconds.nanos of the first chunk; HashScan: /{network}/transaction/{this} */
  consensusTimestamp: string;
  chunks: number;
  bytes: number;
};

/**
 * Publishes one receipt as UTF-8 JSON. Receipts over 1024 bytes are split
 * into chunks by the SDK; mirror node readers reassemble them with
 * chunk_info. Returns the sequence number of the first chunk.
 */
export async function publishReceipt(
  client: Client,
  topicId: TopicId | string,
  doc: DecisionReceipt,
  submitKey: PrivateKey,
): Promise<Published> {
  const json = JSON.stringify(doc);
  const bytes = new TextEncoder().encode(json).length;
  const id = typeof topicId === "string" ? TopicId.fromString(topicId) : topicId;
  const tx = await new TopicMessageSubmitTransaction()
    .setTopicId(id)
    .setMessage(json)
    .setMaxChunks(20)
    .freezeWith(client);
  const signed = await tx.sign(submitKey);
  const responses = await signed.executeAll(client);
  const first = responses[0];
  if (!first) throw new Error("no response from topic submit");
  const receipt = await first.getReceipt(client);
  // The consensus timestamp of the first chunk is what HashScan links by
  // (/{network}/transaction/{timestamp}); there is no per-message topic page.
  const record = await first.getRecord(client);
  return {
    topicId: id.toString(),
    sequenceNumber: Number(receipt.topicSequenceNumber ?? 0),
    transactionId: first.transactionId.toString(),
    consensusTimestamp: record.consensusTimestamp.toString(),
    chunks: responses.length,
    bytes,
  };
}
