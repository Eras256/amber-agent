# Decisions page: interface spec

Given to Claude Code to build the public decisions page in `web/`.

1. Workspace `web/`, package `@amber/web`, added to the root workspaces.
2. Receipt code is imported from `agent/src/receipt/receipt.ts` by relative path
   (`verifyReceipt`, `verifyChain`, `contentHash`, `DecisionReceipt`); the page
   does not change those files.
3. Data comes from HCS through the mirror node REST API, with no backend:
   `GET {mirror}/api/v1/topics/{topicId}/messages?order=asc&limit=100`, following
   `links.next`. Each message is base64 -> UTF-8 -> JSON = one full receipt.
   Messages over 1024 bytes arrive in chunks: group by
   `chunk_info.initial_transaction_id`, join in `chunk_info.number` order once all
   `chunk_info.total` chunks are present, and use the first chunk's
   `sequence_number`. Run `verifyChain` in sequence order and show
   `payer_account_id` (it should be the agent's account).
4. Config: `VITE_AMBER_NETWORK` (testnet | mainnet) and `VITE_AMBER_TOPIC_ID`.
   Until the topic exists, use fixtures made with `buildReceipt` and a throwaway
   `Wallet.createRandom()` key in dev only; never commit a real key.
5. Links: `https://hashscan.io/{network}/topic/{topicId}` and
   `https://hashscan.io/{network}/transaction/{txId}`. SIGNED receipts may carry
   an optional `record.execution = { transactionId }`.
6. The page is read-only: no wallet, no keys, no on-chain action by visitors.

Screens: a list of decisions (outcome, amount, rule or reason, time, HashScan
link), a detail page per receipt (forecast, proposal, infoPurchase if present,
rule applied, prev, approval), and a Verify button that recomputes hash,
signature and chain in the browser with a clear pass or fail. The dev fixtures
include a tampered receipt that fails Verify.
