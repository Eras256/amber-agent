// Publishes one labeled self-test DENY receipt to the receipts topic, to prove
// the sign -> hash -> HCS path end to end. Usage: npm run receipt:selftest [-- <prevHash>]
import { Wallet } from "ethers";
import { loadSecrets } from "./env.js";
import { caip2, hashscan, makeClient, operatorFromEnv } from "../hedera/client.js";
import { publishReceipt } from "../hcs/receipts-topic.js";
import { buildReceipt, type DecisionRecord, verifyReceipt } from "../receipt/receipt.js";

const network = "testnet";
loadSecrets(network);
const topicId = process.env.AMBER_TOPIC_ID;
if (!topicId) throw new Error("AMBER_TOPIC_ID is not set (run npm run topic:create first)");
const operator = operatorFromEnv();
const signer = new Wallet(process.env.HEDERA_OPERATOR_KEY!);
const prev = process.argv[2];

const record: DecisionRecord = {
  decision: {
    outcome: "DENY",
    policyVersion: "selftest",
    reason: "self-test receipt: destination not in allowlist (no transaction was built)",
  },
  intent: {
    amount: "0",
    asset: "HBAR",
    contextHash: "0".repeat(64),
    decimals: 8,
    from: signer.address,
    method: "selftest",
    network: caip2(network),
    nonce: String(Date.now()),
    payloadHash: "0".repeat(64),
    resource: "selftest",
    to: "0.0.0",
  },
  labels: ["selftest"],
  purpose: { note: "end-to-end check of the receipt path" },
  ...(prev ? { prev } : {}),
};

const doc = await buildReceipt(record, signer);
const check = verifyReceipt(doc);
if (!check.ok) throw new Error(`receipt does not verify: ${check.problems.join("; ")}`);

const client = makeClient(network, operator);
try {
  const p = await publishReceipt(client, topicId, doc, operator.key);
  console.log(`content_sha256 ${doc.content_sha256}`);
  console.log(`topic ${p.topicId} seq ${p.sequenceNumber} chunks ${p.chunks} bytes ${p.bytes}`);
  console.log(`tx ${p.transactionId}`);
  console.log(hashscan(network, `topic/${p.topicId}/message/${p.sequenceNumber}`));
} finally {
  client.close();
}
