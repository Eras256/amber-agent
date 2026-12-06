// Landing sections of the decisions page. Static copy only: every claim here
// is about code that is on main and working (forecast, the model's data
// decision and proposal, policy, the 2-of-2 vault proven on testnet, signed
// receipts on HCS testnet, in-browser verification).

import { badge, type Child, ext, h } from "./dom.js";

export const REPO_URL = "https://github.com/Eras256/amber-agent";

/** mainnetLive: the mainnet topic has at least one receipt (read from the mirror node, never assumed). */
export function hero(mainnetLive = false, art: HTMLElement | null = null): HTMLElement {
  return h(
    "section",
    { class: `hero${art ? " has-art" : ""}` },
    h(
      "div",
      { class: "hero-copy" },
    h(
      "p",
      { class: "eyebrow" },
      h("span", { class: "dot", "aria-hidden": "true" }),
      mainnetLive ? "Live on Hedera mainnet and testnet, decisions by Claude Opus 5.5" : "Live on Hedera testnet, decisions by Claude Opus 5.5",
    ),
    h("h1", {}, "An agent that knows what it doesn't need to know."),
    h(
      "p",
      { class: "lead" },
      "Before every trade, Amber decides whether paying for an extra quote over x402 could change its mind, " +
        "writes down what would, and only then proposes. Every choice, including the data it chose not to buy " +
        "and the trades it was refused, is a signed receipt on Hedera that anyone can check and count.",
    ),
    h(
      "div",
      { class: "actions" },
      h("a", { href: "#thinking", class: "btn primary" }, "Read its latest reasoning"),
      h("a", { href: "#/proof", class: "btn ghost" }, "Check every claim"),
      h("a", { href: "#/decisions", class: "btn ghost" }, "All decisions"),
      ext(REPO_URL, "GitHub", { class: "btn ghost" }),
    ),
    ),
    art,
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
    {
      class: "flow flow-5",
      role: "img",
      "aria-label":
        "Forecast, then the model decides whether paid data is worth it, then a proposal with confidence and what would change its mind, then the policy and the network, then a signed receipt on HCS",
    },
    flowNode("Input", "Forecast", "trend and volatility from a public pool"),
    arrow(),
    flowNode("Model", "Worth knowing?", "buy an extra quote over x402, or skip and say why"),
    arrow(),
    flowNode("Model", "Proposal", "swap or hold, with confidence and what would change its mind"),
    arrow(),
    flowNode(
      "Rules + network",
      "Policy, then Hedera",
      "caps and allowlists; in vault mode the network waits for a human signature",
      h("span", { class: "flow-badges" }, badge("ALLOW"), badge("WAIT"), badge("DENY")),
    ),
    arrow(),
    flowNode("Proof", "Receipt on HCS", "signed, chained, countable"),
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
      { class: "steps steps-4" },
      step(
        "1",
        "It decides what is worth knowing",
        "With only free data, the model decides whether an independent quote, paid over x402, could change " +
          "its action. If not, it skips the purchase and says why. A fixed rule would buy whenever the market is volatile.",
      ),
      step(
        "2",
        "It commits before it acts",
        "Every proposal carries a confidence and one sentence on what would change it. If it bought the quote, " +
          "it proposes again, and the receipt keeps both proposals.",
      ),
      step(
        "3",
        "Rules, then the network",
        "Fixed rules check spend caps, allowlisted tokens and routers, and a rate limit before anything is signed. " +
          "In vault mode the funds sit behind a 2-of-2 key list: the agent can only schedule a trade, and Hedera " +
          "runs it after a human co-signs.",
      ),
      step(
        "4",
        "HCS keeps score",
        "The forecast, the data decision, the proposals and the rule that applied are signed by the agent and " +
          "written to the Hedera Consensus Service, chained to the receipt before, on a topic no one can edit.",
      ),
    ),
  );
}

export function whyItMatters(): HTMLElement {
  const card = (title: string, text: string) => h("div", { class: "why-card" }, h("h3", {}, title), h("p", {}, text));
  return h(
    "section",
    { class: "band" },
    h("h2", { class: "section-title" }, "What is different"),
    h(
      "div",
      { class: "why why-2" },
      card(
        "Guardrails ask how much. Amber also asks whether.",
        "Spending limits stop an agent from overspending. Amber first decides if an x402 payment for information " +
          "is worth making at all, and the receipt shows whether that data changed the decision.",
      ),
      card(
        "You can grade it, not only audit it",
        "Each receipt holds the proposal before and after the paid data, and the agent's own sentence on what " +
          "would change its mind. Count how often the data mattered, or how often it skipped where a fixed rule would have paid.",
      ),
      card(
        "Approval that Hedera enforces",
        "A 2-of-2 key list and a scheduled transaction, with no contract of ours: with the agent key alone a " +
          "trade can be scheduled but not executed. On mainnet, Claude's first swap waited in the vault until a human " +
          "co-signed it, and Hedera ran it 1 ns after that signature; on testnet the same happened with a swap a human " +
          "approved 2.5 minutes after Claude proposed it.",
      ),
      card(
        "Verify it in your browser",
        "This page has no server. It reads the mainnet and testnet topics from the public mirror node and " +
          "recomputes every hash, signature, chain link and count locally.",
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
      ext("https://hashscan.io/mainnet/topic/0.0.10977539", "Mainnet topic 0.0.10977539 on HashScan"),
      h("a", { href: "#/decisions" }, "All decisions"),
      h("a", { href: "#/proof" }, "Proof"),
      h("a", { href: "/llms.txt" }, "For AI reviewers (llms.txt)"),
      ext(`${REPO_URL}/blob/main/AI_USAGE.md`, "How AI was used"),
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
