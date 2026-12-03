// Landing sections of the decisions page. Static copy only: every claim here
// is about code that is on main and working (forecast, model proposal,
// policy, signed receipts on HCS testnet, in-browser verification).

import { badge, type Child, ext, h } from "./dom.js";

export const REPO_URL = "https://github.com/Eras256/amber-agent";

export function hero(): HTMLElement {
  return h(
    "section",
    { class: "hero" },
    h("p", { class: "eyebrow" }, h("span", { class: "dot", "aria-hidden": "true" }), "Receipts live on Hedera testnet"),
    h("h1", {}, "The model proposes, the policy decides, HCS proves it."),
    h(
      "p",
      { class: "lead" },
      "Amber is an AI agent built to trade only its own team funds on Hedera. Every decision it makes, " +
        "refusals included, is written as a signed receipt that anyone can verify.",
    ),
    h(
      "div",
      { class: "actions" },
      h("a", { href: "#/decisions", class: "btn primary" }, "See live decisions"),
      ext(REPO_URL, "Code on GitHub", { class: "btn ghost" }),
    ),
  );
}

function flowNode(step: string, title: string, body: Child, extra: Child = null): HTMLElement {
  return h(
    "div",
    { class: "flow-node" },
    h("span", { class: "flow-step" }, step),
    h("strong", {}, title),
    h("span", { class: "flow-body" }, body),
    extra,
  );
}

const arrow = () => h("div", { class: "flow-arrow", "aria-hidden": "true" });

export function howItWorks(): HTMLElement {
  const diagram = h(
    "div",
    { class: "flow", role: "img", "aria-label": "Forecast, then model proposal, then policy ALLOW, WAIT or DENY, then a signed receipt on HCS" },
    flowNode("Input", "Forecast", "trend and volatility from recent prices"),
    arrow(),
    flowNode("Model", "Proposal", "swap or hold, with its reason"),
    arrow(),
    flowNode(
      "Rules",
      "Policy",
      "checked before anything is signed",
      h("span", { class: "flow-badges" }, badge("ALLOW"), badge("WAIT"), badge("DENY")),
    ),
    arrow(),
    flowNode("Proof", "Receipt on HCS", "signed and chained to the one before"),
  );

  const step = (n: string, title: string, text: string) =>
    h("li", { class: "step" }, h("span", { class: "step-n" }, n), h("h3", {}, title), h("p", {}, text));

  return h(
    "section",
    { class: "band", id: "how" },
    h("h2", { class: "section-title" }, "How it works"),
    diagram,
    h(
      "ol",
      { class: "steps" },
      step(
        "1",
        "The model proposes",
        "A deterministic forecast turns recent prices into a trend and a volatility reading. " +
          "A language model reads it and proposes a swap or a hold, with its reason. It cannot sign anything.",
      ),
      step(
        "2",
        "The policy decides",
        "Fixed rules check the proposal first: spend caps, allowlisted tokens and routers, a rate limit " +
          "and a human-approval threshold. The answer is ALLOW, WAIT for approval, or DENY.",
      ),
      step(
        "3",
        "HCS proves it",
        "The decision, with the forecast, the proposal and the rule that applied, is signed by the agent's key " +
          "and written to the Hedera Consensus Service, chained to the receipt before it.",
      ),
    ),
  );
}

export function whyItMatters(): HTMLElement {
  const card = (title: string, text: string) => h("div", { class: "why-card" }, h("h3", {}, title), h("p", {}, text));
  return h(
    "section",
    { class: "band" },
    h("h2", { class: "section-title" }, "Why it matters"),
    h(
      "div",
      { class: "why" },
      card(
        "Rules before signatures",
        "The policy decides before any transaction is signed. The model only proposes, so a bad answer " +
          "becomes a refusal on the record, not a trade.",
      ),
      card(
        "Refusals leave a record",
        "A DENY or a WAIT is written just like an allowed trade. You see what the agent wanted to do " +
          "and which rule stopped it, not only what it did.",
      ),
      card(
        "Verify it in your browser",
        "This page has no server. It reads the topic from the public mirror node and recomputes every hash, " +
          "signature and chain link locally. The topic has no admin key, so the log cannot be edited or deleted.",
      ),
    ),
  );
}

export function siteFooter(topicLink: Child): HTMLElement {
  return h(
    "footer",
    { class: "site-footer" },
    h(
      "div",
      { class: "footer-links" },
      ext(REPO_URL, "GitHub"),
      topicLink,
      h("a", { href: "#/decisions" }, "All decisions"),
    ),
    h("p", {}, "Experimental; trades only its own team funds; not financial advice."),
    h(
      "p",
      { class: "muted" },
      "Read-only: no wallet, no keys, nothing on this page can move funds. " +
        "Built on Hedera. Not affiliated with, sponsored, or endorsed by Hedera Hashgraph, LLC.",
    ),
  );
}
