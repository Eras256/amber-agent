# AI usage

ETHGlobal asks every team to say where and how AI was used. This file is updated
with each change: one row per file or part.

## Tools

- Claude Code (model: Claude Opus 5.5), used for research, planning and writing code.
  Every commit it helped with carries a `Co-Authored-By: Claude` trailer.
- All prompts and specs given to AI tools are kept in [`prompts/`](./prompts/).

## Where AI was used

| File or part | What the AI did | What the team did |
| --- | --- | --- |
| Planning documents | Drafted before the event start from the team's idea; no code | Decided scope, reviewed and edited |
| README.md, AI_USAGE.md, .gitignore | Drafted | Reviewed |
| LICENSE | None (official Apache-2.0 text) | Chose the license |
| agent/ workspace setup, agent/src/config.ts + test | Wrote the code and tests | Chose the stack; decided that the model is set by config and mainnet is off by default |
| agent/src/receipt/canonical.ts + test | Wrote the code and tests | Reviewed |
| agent/src/receipt/receipt.ts + test | Wrote the code and tests from the receipt spec below and the team's extensions | Chose the receipt fields and extensions (prev, policyHash, forecast, proposal, infoPurchase, approval) |
| web/ workspace setup (package.json, tsconfig.json), root workspaces entry | Wrote the setup | Chose a read-only page with no backend and no wallet |
| web/src/config.ts, web/src/mirror.ts + test/mirror.test.ts | Wrote the code and tests: mirror node paging, chunk reassembly, base64 -> UTF-8 -> JSON | Defined the data source and config from the agent's interface; reviewed |
| web/src/verify.ts, web/src/fixtures.ts + test/verify.test.ts | Wrote the code and tests: per-receipt and chain checks, dev fixtures signed with a throwaway key and one tampered receipt | Chose what Verify checks and the tampered-receipt demo; reviewed |
| web/index.html, web/src/main.ts, web/src/style.css, web/.env.example | Wrote the page: decisions list, receipt detail, Verify panel (hash, signature, chain link, payer) | Chose the screens, what each one shows and the demo story; reviewed screenshots |
| web/src/format.ts + test/format.test.ts | Wrote the code and tests | Reviewed |
| agent/src/hedera/client.ts + test | Wrote the code and tests | Generated the testnet key and funded it from the faucet |
| agent/src/hcs/receipts-topic.ts | Wrote the code | Decided: submit key = agent key, no admin key (log cannot be rewritten) |
| agent/src/cli/* (create-topic, selftest-receipt) | Wrote the scripts, ran them on testnet and checked the result on the mirror node | Approved running them on testnet |
| agent/src/forecast/forecast.ts + test | Wrote the code and tests (EWMA trend, realized volatility, buy/skip rule for paid data) | Chose a deterministic forecast and the value-of-information idea |
| agent/src/policy/policy.ts + test | Wrote the code and tests | Set every limit: USD caps, mainnet approval for every swap, x402 caps, rate limit |
| agent/src/proposer/proposer.ts + test, agent/src/config.ts | Wrote the code, the system prompt and tests (model calls are mocked in tests) | Decided: the model only proposes; Claude by default; any other provider is testnet-only in code; bad output becomes a MALFORMED receipt |
| agent/src/loop/*, agent/src/market/price.ts, agent/src/hcs/last-receipt.ts, agent/src/cli/loop.ts + tests | Wrote the loop, ran it on testnet with the scripted proposer and verified the chain on the mirror node | Decided: a receipt for every outcome, a separate HOLD outcome, state outside the repo, one fixed rate per run |
| agent/src/receipt/receipt.ts (HOLD, approval, execution, verifyApproval) | Wrote the schema changes and tests | Agreed the approval and execution fields with the page |
| agent/src/exec/saucerswap.ts, agent/src/cli/setup-associate.ts, execution in agent/src/loop/tick.ts + tests | Wrote the swap builder and executor, ran real testnet swaps, diagnosed the first revert from the mirror node | Approved real testnet swaps; decided spend only counts confirmed executions |
| agent/src/loop/approvals.ts, agent/src/cli/approve.ts, agent/src/cli/setup-approver.ts, allowApprovers in policy, verifyApproval(record, waitDoc) + tests | Wrote the off-chain approval flow and tests (forged, self-signed, unlisted, over-cap and expired cases) | Found the gap (any key could sign an approval) via the hub review; decided approvals are signed by a separate human key and checked against the WAIT's approver list |
| agent/src/x402/buy.ts, allowDataSellers in policy, x402 purchase in agent/src/loop/tick.ts + tests | Found the third-party seller in Blocky402's bazaar, wrote the policy-gated x402 client with @x402/core and @x402/hedera, made one real testnet purchase and checked its settlement on the mirror node | Chose to pay a third-party seller instead of our own server; approved the testnet purchase |
| agent/src/cli/loop.ts (always save state), settledWaits in agent/src/hcs/last-receipt.ts + test | Found and fixed its own bug (an --only-pending run skipped saving state, which later produced a wrong EXPIRED at seq 35), and added a guard against stale state | Asked for the bug and the wrong receipt to be disclosed |
| agent/src/networks.ts, agent/src/cli/network-flag.ts, mainnet and dry-run paths in agent/src/cli/*, runCapUsd in policy + tests | Wrote mainnet readiness from the SaucerSwap docs ids (checked on the mirror node) and a dry-run mode, and ran a testnet dry run to show it changes nothing | Set the mainnet rules: every swap waits for a human, 3 USD budget, x402 off on mainnet, no mainnet transaction before Saturday without approval per swap |
| agent/src/exec/schedule.ts, agent/src/cli/setup-vault.ts, vault mode in agent/src/cli/loop.ts and approve.ts, scheduled settle in agent/src/loop/* + tests | Ran testnet spikes with throwaway keys (2-of-2 KeyList vault, ScheduleCreate, ScheduleSign), diagnosed two failures from the mirror node (vault max-fee, gas for token association; TokenAssociate is not schedulable), then wrote the vault flow and tests | Chose network-enforced approval as the top priority after talking to judges; approved the design where the approver's own account pays ScheduleSign and the agent key never touches approve |
| web/src/fixtures.ts, web/src/format.ts, web/src/main.ts (infoPurchase) | Aligned the demo infoPurchase with the agent's shape and formatted its cost | Gave the agent's infoPurchase shape; reviewed |
| web/src/config.ts, web/src/main.ts, web/test/mirror.test.ts (HashScan message links) | Wrote the link helper and test; found that HashScan has no /topic/{id}/message/{seq} page and linked the first chunk's transaction instead | Asked for per-message links; checked them against the live topic |
| vercel.json, decisions page deploy | Wrote vercel.json and checked the root build locally; ran the Vercel CLI deploy from a clean clone of main on 2026-12-03 (no Git integration) and checked the live page in a browser (Verify all, HashScan links, requests only to the mirror node) | Chose Vercel; deployed under Monse's own Vercel account; set the three public build values (network, topic id, agent account) |
| web/src/main.ts (env keys) | Passed only the three VITE_AMBER_* keys to readConfig and checked with a probe build that other VITE_* variables are no longer inlined | Spotted the host observability config in the live bundle; reviewed |
| web/src/landing.ts, web/src/dom.ts, web/src/routes.ts + test/routes.test.ts, web/src/main.ts, web/src/style.css, web/src/format.ts (landing) | Wrote the landing (hero, how it works, why it matters, live proof from the real topic, footer), the routes and the responsive styles; checked at 375, 768 and 1280 px against the live topic | Set the structure and the rule to claim only what is on main; reviewed the copy and screenshots |
| web/src/main.ts, web/src/format.ts, web/src/fixtures.ts, web/src/style.css + test/format.test.ts (receipt states) | Wrote the outcome explanations, the swap transaction line, the SCRIPTED badge and the demo receipts for MALFORMED, ENGINE_ERROR and EXPIRED | Asked for each state and the scripted label; reviewed screenshots |
| web/src/format.ts, web/src/fixtures.ts + test/format.test.ts (HOLD) | Added the HOLD explanation and switched the demo hold receipt to HOLD; checked the live topic passes Verify with it | Asked for HOLD to read as neutral, apart from DENY |
| web/src/verify.ts, web/src/main.ts, web/src/config.ts, web/src/fixtures.ts + test/verify.test.ts, test/mirror.test.ts (approval and execution) | Wrote the approval check (verifyApproval plus "wait is an earlier WAIT on this topic"), the approval <-> WAIT links, the schedule and execution display, and the tests | Confirmed the final receipt schema with the agent side; reviewed screenshots |
| web/src/verify.ts, web/src/main.ts, web/src/fixtures.ts, web/src/style.css + test/verify.test.ts (WAIT approval on the page) | Moved the page to verifyApproval(record, waitDoc), made a rejected approval on a DENY a recorded reason instead of a failure, added the WAIT follow-up states and the demo flows (approved and executed, rejected, expired), and rewrote the approval tests | Asked for the new receipts to show and for the page to keep passing on #22; reviewed screenshots on demo and live data |
| web/src/main.ts, web/src/config.ts, web/src/fixtures.ts + test/mirror.test.ts, test/verify.test.ts (x402 purchase on the page) | Wrote the Info purchase card (cost, seller account link, settlement transaction link, refused and failed as text), the account link helper, and the paid and refused demo purchases; checked the HashScan URL forms with the real settlement | Gave the infoPurchase shape and the real settlement to reference; reviewed |
| web/src/verify.ts, web/src/main.ts, web/src/annotations.ts, web/src/fixtures.ts, web/src/style.css + test/verify.test.ts (conflicting WAIT follow-ups) | Wrote resolveWait (first follow-up wins, an ALLOWED keeps its execution), the conflicting follow-up warnings, the team-notes file and the fixture and tests | Set the rule (first follow-up wins, warn without hiding, no FAIL) and gave the cause of the wrong receipt |

## Origin of the receipt format

The receipt document shape is adapted from decision-receipt-v1, an open Apache-2.0 spec the team
also maintains in another project (Nirium):
https://github.com/nirium-protocol/nirium-solana/blob/main/docs/decision-receipt-v1.md.
No code was reused; everything in this repo was written during the event.

Rows for the code are added as each part lands.
