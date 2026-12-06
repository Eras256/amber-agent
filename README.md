# Amber

**The model proposes, the policy decides, HCS proves it.**

Amber is an AI agent that trades only its own team funds on Hedera. A language model proposes a
swap or a hold. A deterministic policy decides ALLOWED, WAIT or DENY before anything is signed.
Every decision is written to the Hedera Consensus Service (HCS) as a signed, chained,
tamper-evident receipt.

Two things set it apart:

- **The network enforces the approval, not a contract we wrote.** The swap funds sit in a vault
  whose key is a 2-of-2 KeyList (agent + human approver). The agent can only schedule a swap
  (ScheduleCreate). Hedera runs it after the human signs (ScheduleSign). The swap itself goes
  through SaucerSwap's own router.
- **Every decision is on HCS, including the ones we refused.** Denials, holds, malformed model
  output and pending approvals get a receipt too, on a topic with no admin key, so the log cannot
  be edited or deleted.

> Status: built during ETHGlobal Agentic Markets (Dec 3-6, 2026). Planning documents were drafted
> before the start; all code was written during the event. Running on Hedera testnet; the mainnet
> vault is set up but has not run a swap yet (see [Mainnet](#mainnet)). Proposals in the published
> receipts are **scripted** (labeled `scripted` in each one); the live model is wired in and tested
> with mocks, and has not run against the network yet.

- Decisions page: [amber-agent-ebon.vercel.app](https://amber-agent-ebon.vercel.app). Read-only: it
  reads the testnet topic from the public mirror node and re-checks every receipt's hash,
  signature, chain and approvals in your browser. No wallet, no keys.
- Receipts topic (testnet): [0.0.11718389](https://hashscan.io/testnet/topic/0.0.11718389).

## If the agent key is stolen

Whoever holds the agent key alone can create a schedule for a swap from the vault, and the
schedule waits there. Without the approver's signature Hedera does not run it, and when the WAIT
window ends it expires. The vault's key is visible on the mirror node: it is a threshold key of
2 with two keys, the agent's and the approver's.

What a stolen agent key can still do: spend the HBAR held in the agent's own account, which pays
fees and the small x402 data budget (about 5 HBAR on mainnet today). It cannot move the vault.

## Verify it yourself

Every claim below is a public mirror node record. The JSON links need no account and no
JavaScript.

| Claim | Mirror node (JSON) | Explorer |
| --- | --- | --- |
| The receipts topic has no admin key and only the agent can write to it | [topic](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389): `admin_key` is `null` | [HashScan](https://hashscan.io/testnet/topic/0.0.11718389) |
| The vault needs 2 of 2 signatures | [account 0.0.11740689](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11740689): `key` starts `2a4e0802`, a threshold key with threshold 2; its first key is the [agent's](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11718367) (`035782e4...`) | [HashScan](https://hashscan.io/testnet/account/0.0.11740689) |
| A swap scheduled by the agent ran only after the approver signed | [schedule 0.0.11740724](https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11740724): two `signatures`; `executed_timestamp` is 1 ns after the second (the approver's ScheduleSign) | [HashScan](https://hashscan.io/testnet/schedule/0.0.11740724) |
| The scheduled swap succeeded and paid out of the vault | [scheduled transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796450525-907412593?scheduled=true): `CONTRACTCALL`, `SUCCESS`, `scheduled: true` | |
| Same flow end to end with the real commands, on a vault that associated its token by co-signature | [schedule 0.0.11741343](https://testnet.mirrornode.hedera.com/api/v1/schedules/0.0.11741343), [vault 0.0.11741338](https://testnet.mirrornode.hedera.com/api/v1/accounts/0.0.11741338) | [HashScan](https://hashscan.io/testnet/schedule/0.0.11741343) |
| A refusal is on the record | [topic messages](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11718389/messages?limit=25), seq 9: `DENY`, "token 0.0.666666 is not in the allowlist"; seq 21: `DENY`, rate limit | decisions page |
| A real swap after the policy said ALLOWED | [transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11718367-1796334250-409489468): `CONTRACTCALL`, `SUCCESS` (receipts seq 17 and 19) | [HashScan](https://hashscan.io/testnet/transaction/1796334253.947785537) |
| A paid x402 data call to a seller that is not ours | [transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.7162784-1796336234-796925415): 1,000,000 tinybar from the agent `0.0.11718367` to `0.0.11716440` (receipts seq 37 and 39) | |
| Mainnet vault: 2 of 2, token associated by co-signature | [account 0.0.10977540](https://mainnet.mirrornode.hedera.com/api/v1/accounts/0.0.10977540), [association](https://mainnet.mirrornode.hedera.com/api/v1/transactions/0.0.10977533-1796494415-453848000): `TOKENASSOCIATE`, `SUCCESS` | [HashScan](https://hashscan.io/mainnet/account/0.0.10977540) |

Receipts larger than one HCS message are split into chunks; the decisions page joins them and
checks the hash and signature of each receipt.

Honest note on the two testnet schedules: they were proof runs with a throwaway approver key, and
the approver signed about one second after the schedule was created. What they show is that
execution happened at the approver's signature, not at creation.

## What happens on each decision

1. **Price**: HBAR/USD from the reserves of the SaucerSwap V1 USDC/HBAR pool on Hedera mainnet
   (public API). Testnet pool prices mean nothing, so the forecast always uses mainnet data.
2. **Forecast** (deterministic): fast and slow EWMA trend with a strength score, and realized
   volatility of log returns.
3. **Value of information**: when the market is volatile or the signal is ambiguous, the agent
   buys a second data point over x402; when the trend is clear it skips the call. The purchase
   goes through the policy first.
4. **Proposal**: the model proposes `swap` or `hold`. Its output is validated; bad output becomes a
   `MALFORMED` receipt, never a crash. Only validated numbers from the data seller reach the model.
5. **Policy** (deterministic, no model): ALLOWED, WAIT or DENY.
6. **Execution**: the swap is built first and its hash goes into the receipt. In vault mode, every
   swap WAITs: the agent schedules that exact swap and the WAIT receipt carries the `scheduleId`.
   The human approves with ScheduleSign from their own account; the loop then reads the schedule's
   state from the mirror node and publishes `SIGNED`, `ENGINE_ERROR` or `EXPIRED`.
7. **Receipt**: every outcome is published to HCS, chained to the previous one with `prev`.

Outcomes: `ALLOWED`, `SIGNED`, `WAIT`, `DENY`, `HOLD` (the model chose not to act),
`EXPIRED`, `MALFORMED`, `ENGINE_ERROR`.

## The policy

| Rule | Testnet | Mainnet |
| --- | --- | --- |
| Token the agent may buy | SAUCE `0.0.1183558` | SAUCE `0.0.731861` |
| Router it may pay | SaucerSwap V1 `0.0.19264` | SaucerSwap V1 `0.0.3045981` |
| Hard cap per swap | 0.25 USD | 0.25 USD |
| Human approval | above 0.10 USD; every swap in vault mode | every swap; vault mode required |
| Total spend per run (amount plus fees, including the ScheduleCreate fee) | 1 USD | 2 USD by default, 3 USD ceiling in code |
| Rate limit | one swap every 120 s | one swap every 600 s |
| WAIT expires after | 10 min | 30 min |
| x402 data | allowed fee payer and seller only; 0.01 USD per call, 0.20 USD total | off (no seller allowed) |

Limits are set in USD and converted to tinybars once per run. The full config, including the
rate and the approver list, is hashed into `policyHash` on every receipt, so a receipt proves
which limits were active. On mainnet the model must be Claude; other providers are refused in
code.

## Human approval, before and after the vault

- **Before the vault** (testnet receipts seq 27 to 32): the agent's account had a single key. The
  approver signed `amber-approve-v1:<WAIT receipt hash>` off-chain and our loop checked it. The
  network would have accepted a swap signed by the agent alone. That gap is why the vault exists.
- **With the vault** (current code): the approval is a ScheduleSign on Hedera, paid by the
  approver's own account. The `approve` command loads only the approver key, never the agent key.
  The signed statement is still recorded in the receipts.
- Every WAIT lists the allowed approvers. A forged, unlisted, self-signed or late approval is
  published as `DENY` with the reason.
- The vault must hold the token before its first swap, and neither key alone can associate it:
  the agent prepares a `TokenAssociate`, the approver checks it and co-signs. The approver's
  command refuses anything else (a transfer out, another account, another token).

## Mainnet

- Receipts topic [0.0.10977539](https://mainnet.mirrornode.hedera.com/api/v1/topics/0.0.10977539)
  (no admin key; no receipts yet).
- Vault [0.0.10977540](https://mainnet.mirrornode.hedera.com/api/v1/accounts/0.0.10977540):
  2-of-2 KeyList, 4 HBAR, SAUCE associated by co-signature.
- No mainnet swap has run yet. When one does, its WAIT, schedule and SIGNED receipt will be on that
  topic and this section will link them.
- The decisions page reads testnet only for now.

## Hedera services used

| Service | How Amber uses it |
| --- | --- |
| Consensus Service (HCS) | One topic per network for the decision receipts; submit key = agent key, no admin key |
| Scheduled transactions | ScheduleCreate holds each vault swap until the human's ScheduleSign |
| Accounts and keys | The vault's 2-of-2 KeyList is what enforces the approval |
| Token Service (HTS) | Token association for the vault, co-signed by both keys |
| Smart contract calls | Swaps through the SaucerSwap V1 router |
| Mirror node | Schedule state for the loop, and every check on the decisions page |
| x402 on Hedera | Paid data calls through the Blocky402 facilitator, gated by the policy |

## Network footprint per agent

Measured on the testnet topic: 19 receipts took 40 HCS messages (a receipt is 2 or 3 chunks).

- One receipts topic and one 2-of-2 vault account per agent, plus one co-signed token
  association per token it may buy.
- 2 to 3 HCS messages for every decision, whether the agent acts or not.
- Per approved swap: one ScheduleCreate, one ScheduleSign from the approver's own account, and
  the scheduled contract call. Each approver is a Hedera account of their own.

## Known issues

- **Testnet seq 35 is a wrong `EXPIRED`** for WAIT 27, which had already been approved and executed
  (seq 29 and 32). Cause: a loop state bug, fixed in #27. The topic is append-only, so the receipt
  stays; the decisions page flags it as a conflicting follow-up.
- Published proposals are scripted (see Status).
- No vault-mode receipt is on the testnet topic yet; the vault flow is shown by the schedules in
  the table above.

## Setup

Requirements: Node 20+, a Hedera account with an ECDSA key.

```bash
npm install
# secrets live outside the repo: ~/.amber-keys/hedera-testnet.env
#   HEDERA_OPERATOR_ID=0.0.x
#   HEDERA_OPERATOR_KEY=0x...
#   AMBER_TOPIC_ID=0.0.x             (create one with: npm run -w @amber/agent topic:create)
#   AMBER_APPROVERS=0x...             (public address printed by setup:approver)
#   AMBER_APPROVER_PUBKEY=...         (printed by: approve -- --pubkey)
#   AMBER_VAULT_ID=0.0.x              (printed by setup:vault)
npm run -w @amber/agent setup:associate         # one time: associate SAUCE with the agent account
npm run -w @amber/agent setup:approver          # one time: the human approver key
npm run -w @amber/agent approve -- --pubkey     # the approver's public key, for the vault
npm run -w @amber/agent setup:vault -- 4 --no-seed
npm run -w @amber/agent vault:associate         # agent prepares the token association
npm run -w @amber/agent approve -- --associate  # approver checks and co-signs it
AGENT_LLM_PROVIDER=scripted npm run -w @amber/agent loop -- --ticks 5 --interval 130
npm run -w @amber/agent approve                 # list pending WAITs; add the hash to approve one
npm run -w @amber/web dev                       # the decisions page
npm test
```

Add `--mainnet` to these commands for mainnet; it also needs `AGENT_ALLOW_MAINNET=true`, a vault
and an approver, and `loop -- --mainnet --dry-run` rehearses a run without signing anything.

## After the hackathon

- Show mainnet receipts on the decisions page (network switch).
- Run the live model on mainnet within the 2 USD cap, every swap approved by a human.
- More than one approver (for example 2-of-3) using the same KeyList mechanism.

## Reused vs new

**Reused**

- Public libraries: `@hiero-ledger/sdk`, `@x402/core` and `@x402/hedera`, `@anthropic-ai/sdk`,
  `ethers`, `zod`, and Vite and Vitest for the page and tests. Each is listed in `package.json`
  with its own license.
- The receipt document shape is adapted from
  [decision-receipt-v1](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/decision-receipt-v1.md),
  an open Apache-2.0 spec the team also maintains in another project (Nirium).
  No code was reused; everything in this repo was written during the event.

**New in Amber**

- The vault flow: 2-of-2 KeyList, scheduled swaps settled from the schedule's on-chain state, and
  the co-signed token association.
- Receipt extensions: hash chain (`prev`), `policyHash`, forecast, the model's proposal, the
  decision to buy or skip paid data, the approver list on `WAIT`, the `scheduleId`, signed human
  approvals and the executed transaction, all inside the signed record.
- A receipt for every outcome, refusals and pending approvals included.
- The policy, the forecast and value-of-information decision, the policy-gated x402 buyer, the
  swap executor and the decisions page.

AI usage is documented in [AI_USAGE.md](./AI_USAGE.md); the prompts given to AI tools are in
[prompts/](./prompts/).

---

Experimental; trades only its own team funds; not financial advice; no custody of third-party funds.

Built on Hedera. Not affiliated with, sponsored, or endorsed by Hedera Hashgraph, LLC.
