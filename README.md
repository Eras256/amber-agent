# Amber

**The model proposes, the policy decides, HCS proves it.**

Amber is an AI agent built to trade only its own team funds on Hedera. It reads live
market data, forecasts trend and volatility, and lets a language model propose a
swap or a hold. A deterministic policy then decides ALLOW, WAIT or DENY before
anything is signed. Every decision, including the refusals and the ones waiting
for human approval, is written as a signed, chained, tamper-evident receipt to
the Hedera Consensus Service (HCS), so anyone can verify what the agent saw,
what it chose, and which rule stopped it.

> Status: work in progress, built during ETHGlobal Agentic Markets (Dec 3-6, 2026).
> Planning documents were drafted before the start; all code was written during the event.

Receipts topic on Hedera testnet: [0.0.11718389](https://hashscan.io/testnet/topic/0.0.11718389)
(submit key = the agent key; no admin key, so the log cannot be edited or deleted).

Decisions page: [amber-agent-ebon.vercel.app](https://amber-agent-ebon.vercel.app). It is read-only:
it reads the topic from the public mirror node and re-checks every receipt's hash, signature
and chain in your browser. Today it shows the self-test receipts; the agent's own decisions
appear there as the loop lands.

Sections still to come: Setup, Architecture, How the agent decides.
AI usage is documented in [AI_USAGE.md](./AI_USAGE.md).

## Reused vs new

**Reused**

- Public libraries: `ethers`, `zod`, and (as they land) the Hedera SDK, Hedera Agent Kit and
  SaucerSwap plugin. Each is listed in `package.json` with its own license.
- The receipt document shape is adapted from
  [decision-receipt-v1](https://github.com/nirium-protocol/nirium-solana/blob/main/docs/decision-receipt-v1.md),
  an open Apache-2.0 spec the team also maintains in another project (Nirium).
  No code was reused; everything in this repo was written during the event.

**New in Amber**

- Receipt extensions: a hash chain (`prev`), the hash of the active policy (`policyHash`), the
  forecast, the model's proposal and the decision to buy or skip paid data, all inside the signed
  record.
- Receipts for every decision, refusals and pending approvals included, written to HCS (in progress).
- The policy, the forecast and the value-of-information decision, the model proposal, and the
  decisions page (live, read-only). The agent loop that ties them together is in progress.

---

Experimental; trades only its own team funds; not financial advice; no custody of third-party funds.

Built on Hedera. Not affiliated with, sponsored, or endorsed by Hedera Hashgraph, LLC.
