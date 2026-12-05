// Creates the receipts topic and prints its id. Run once per network.
// Usage: npm run -w @amber/agent topic:create [-- --mainnet]   (mainnet needs AGENT_ALLOW_MAINNET=true)
import { loadSecrets } from "./env.js";
import { hashscan, makeClient, operatorFromEnv } from "../hedera/client.js";
import { createReceiptsTopic } from "../hcs/receipts-topic.js";
import { requireNetwork } from "./network-flag.js";

const network = requireNetwork();
loadSecrets(network);
const operator = operatorFromEnv();
const client = makeClient(network, operator);
try {
  const topicId = await createReceiptsTopic(client, operator.key);
  console.log(`topic ${topicId.toString()} (${network})`);
  console.log(hashscan(network, `topic/${topicId.toString()}`));
  console.log(`set AMBER_TOPIC_ID=${topicId.toString()} in your ${network} secrets file`);
} finally {
  client.close();
}
