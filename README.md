# Amber

**The model proposes, the policy decides, HCS proves it.**

Amber is an AI agent built to trade only its own team funds on Hedera. It reads live
market data, forecasts trend and volatility, decides whether an extra data point is worth
paying for, and lets a language model propose a swap or a hold. A deterministic policy then
decides ALLOWED, WAIT or DENY before anything is signed. Every decision, including the
refusals and the ones waiting for human approval, is written as a signed, chained,
tamper-evident receipt to the Hedera Consensus Service (HCS), so anyone can verify what the
agent saw, what it chose, and which rule stopped it.

> Status: built during ETHGlobal Agentic Markets (Dec 3-6, 2026). Running on Hedera testnet.
> Planning documents were drafted before the start; all code was written during the event.
> Proposals are still **scripted** (labeled `scripted` in every receipt) until the agent runs
> the language model with credentials; everything after the proposal is the real pipeline.

- Receipts topic on Hedera testnet: [0.0.11718389](https://hashscan.io/testnet/topic/0.0.11718389)
  (submit key = the agent key; no admin key, so the log cannot be edited or deleted).
- Decisions page: [amber-agent-ebon.vercel.app](https://amber-agent-ebon.vercel.app). Read-only: it reads
  the topic from the public mirror node and re-checks every receipt's hash, signature, chain and
  approvals in your browser. No wallet, no keys.

## What happens on each decision

1. **Price**: HBAR/USD from the reserves of the SaucerSwap V1 USDC/HBAR pool on Hedera mainnet
   (public API, free). Testnet pool prices mean nothing, so the forecast always uses mainnet data.
2. **Forecast** (deterministic): fast and slow EWMA trend with a strength score, and realized
   volatility of log returns.
3. **Value of information**: when the market is volatile or the signal is ambiguous, the agent
   buys a second data point over x402; when the trend is clear it skips the call. The purchase
   goes through the policy first.
4. **Proposal**: the model proposes `swap` or `hold`. Its output is validated; bad output becomes a
   `MALFORMED` receipt, never a crash. Only validated numbers from the data seller reach the model.
5. **Policy** (deterministic, no model): ALLOWED, WAIT or DENY.
6. **Execution**: an ALLOWED swap is built first (its hash goes into the receipt), then signed and
   submitted to the SaucerSwap V1 router; a `SIGNED` receipt with the transaction follows.
7. **Receipt**: every outcome is published to HCS, chained to the previous one with `prev`.

Outcomes: `ALLOWED`, `SIGNED`, `WAIT`, `DENY`, `HOLD` (the model chose not to act),
`EXPIRED`, `MALFORMED`, `ENGINE_ERROR`.

## The policy (testnet)

| Rule | Limit |
| --- | --- |
| Tokens the agent may buy | SAUCE (testnet `0.0.1183558`) |
| Router it may pay | SaucerSwap V1 router (testnet `0.0.19264`) |
| Hard cap per swap | 0.25 USD, above it DENY |
| Human approval | above 0.10 USD the swap WAITs for an allowed human approver |
| Total spend per run | 1 USD (amount plus fees of confirmed swaps) |
| Rate limit | one swap every 120 s |
| x402 data | allowed facilitator fee payer and seller only; 0.01 USD per call, 0.20 USD total |

Limits are set in USD and converted to tinybars once per run. The full config, including the
rate and the approver list, is hashed into `policyHash` on every receipt, so a receipt proves
which limits were active.

## Human approval

A `WAIT` is approved **off-chain**: the approver signs `amber-approve-v1:<WAIT receipt hash>`
with their own key, and the signed approval is recorded in the receipts that follow.

- The approver key is separate from the agent key. Only the `approve` command loads it; the
  loop never does. Both keys live on the same machine, so the separation is by key, not by
  machine.
- Every `WAIT` receipt lists the allowed approvers. An approval counts only if it was signed by
  one of them, for that exact `WAIT`, and not by the agent's own key. A forged, unlisted,
  self-signed or late approval is published as `DENY` with the reason.
- After approval every other limit is checked again before the swap runs.
- This is not enforced by the network: the agent's account has a single key today, so the
  network would accept a swap signed by the agent alone. The policy and the receipts are what
  enforce and prove the approval.

## x402 data

x402 data purchase shown on testnet, from a third-party seller, not an account of ours:
`oracle7.lien.eth`, found in Blocky402's testnet bazaar, selling an HBAR/USD price and
volatility snapshot for 0.01 HBAR per call (payee `0.0.11716440`, facilitator fee payer
`0.0.7162784`). The policy sees the real price, payee and fee payer before anything is signed;
a 402 quoting any other payee is refused and nothing is paid. Receipts record the real cost,
the payee and the settlement transaction.

## Evidence on testnet

All on topic [0.0.11718389](https://hashscan.io/testnet/topic/0.0.11718389); open the decisions page
to see and verify each one.

- First real swap after a policy `ALLOWED`: receipts seq 17 (ALLOWED) and seq 19 (SIGNED),
  [transaction](https://hashscan.io/testnet/transaction/1796334253.947785537).
- Human approval: seq 27 `WAIT` (0.15 USD, above the approval threshold), approved by the human
  key, then seq 29 `ALLOWED` and seq 32 `SIGNED`.
- x402 purchase inside a decision: seq 37 `ALLOWED` and seq 39 `SIGNED`, settlement
  `0.0.7162784@1796336234.796925415` (agent paid 1,000,000 tinybar to the seller).
- Refusals on the record: `DENY` for a token outside the allowlist (seq 9) and for the rate
  limit (seq 21), `HOLD` (seq 11), `MALFORMED` model output (seq 13).

## Known issues

- **Seq 35 is a wrong `EXPIRED`** for WAIT 27, which had already been approved and executed
  (seq 29 and 32). Cause: a loop state bug (an `--only-pending` run did not save state), fixed
  in #27. The topic is append-only, so the receipt stays; the decisions page flags it as a
  conflicting follow-up.
- Proposals are scripted until the model runs with credentials (see Status).
- Mainnet is off in code (`AGENT_ALLOW_MAINNET=false`).

## Setup

Requirements: Node 20+, a Hedera testnet account with an ECDSA key.

```bash
npm install
# secrets live outside the repo: ~/.amber-keys/hedera-testnet.env
#   HEDERA_OPERATOR_ID=0.0.x
#   HEDERA_OPERATOR_KEY=0x...
#   AMBER_TOPIC_ID=0.0.x            (create one with: npm run -w @amber/agent topic:create)
#   AMBER_APPROVERS=0x...            (public address printed by setup:approver)
npm run -w @amber/agent setup:associate   # one time: associate the swap output token
npm run -w @amber/agent setup:approver    # one time: the human approver key
AGENT_LLM_PROVIDER=scripted npm run -w @amber/agent loop -- --ticks 5 --interval 130
npm run -w @amber/agent approve            # list pending WAITs; add the hash to approve one
npm run -w @amber/web dev                  # the decisions page
npm test
```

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

- Receipt extensions: hash chain (`prev`), `policyHash`, forecast, the model's proposal, the
  decision to buy or skip paid data, the approver list on `WAIT`, signed human approvals, and
  the executed transaction, all inside the signed record.
- A receipt for every outcome, refusals and pending approvals included.
- The policy, the forecast and value-of-information decision, the policy-gated x402 buyer, the
  approval flow, the swap executor and the decisions page.

AI usage is documented in [AI_USAGE.md](./AI_USAGE.md).

---

Experimental; trades only its own team funds; not financial advice; no custody of third-party funds.

Built on Hedera. Not affiliated with, sponsored, or endorsed by Hedera Hashgraph, LLC.
