# Amber

**The model proposes, the policy decides, HCS proves it.**

Amber is an AI agent that trades only its own team funds on Hedera. It reads live
market data, forecasts trend and volatility, and lets a language model propose a
swap or a hold. A deterministic policy then decides ALLOW, WAIT or DENY before
anything is signed. Every decision, including the refusals and the ones waiting
for human approval, is written as a signed, chained, tamper-evident receipt to
the Hedera Consensus Service (HCS), so anyone can verify what the agent saw,
what it chose, and which rule stopped it.

> Status: work in progress, built during ETHGlobal Agentic Markets (Dec 3-6, 2026).
> Planning documents were drafted before the start; all code was written during the event.

Sections still to come: Setup, Architecture, How the agent decides, Reused vs new.
AI usage is documented in [AI_USAGE.md](./AI_USAGE.md).

---

Experimental; trades only its own team funds; not financial advice; no custody of third-party funds.

Built on Hedera. Not affiliated with, sponsored, or endorsed by Hedera Hashgraph, LLC.
