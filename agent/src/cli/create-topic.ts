// Creates the receipts topic on testnet and prints its id. Run once per network.
import { loadSecrets } from "./env.js";
import { hashscan, makeClient, operatorFromEnv } from "../hedera/client.js";
import { createReceiptsTopic } from "../hcs/receipts-topic.js";

const network = "testnet";
loadSecrets(network);
const operator = operatorFromEnv();
const client = makeClient(network, operator);
try {
  const topicId = await createReceiptsTopic(client, operator.key);
  console.log(`topic ${topicId.toString()}`);
  console.log(hashscan(network, `topic/${topicId.toString()}`));
  console.log(`set AMBER_TOPIC_ID=${topicId.toString()} in your secrets file`);
} finally {
  client.close();
}
