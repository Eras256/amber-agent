// Public decisions page. Read-only: it fetches public data and verifies it in
// the browser. No wallet, no keys, nothing a visitor can trigger on-chain.
// All untrusted text goes through textContent (never innerHTML).

import "./style.css";
import { contentHash, type DecisionReceipt, STATEMENT_PREFIX, verifyReceipt } from "../../agent/src/receipt/receipt.js";
import { KNOWN_CAUSES } from "./annotations.js";
import { dataStats, type DataView, dataView } from "./datavalue.js";
import {
  hashscanAccountUrl,
  hashscanMessageUrl,
  hashscanScheduleUrl,
  hashscanTopicUrl,
  hashscanTransactionUrl,
  MIRROR_NODES,
  type Network,
  readConfig,
} from "./config.js";
import { badge, type Child, ext, h, mono } from "./dom.js";
import {
  formatAmount,
  formatTime,
  formatTinybar,
  inlineValue,
  isScripted,
  outcomeNote,
  outcomeTone,
  shortHash,
} from "./format.js";
import { download, type ExportRow, exportRows, summarize, toCsv } from "./export.js";
import { heroArt, type SealedChip } from "./heroart.js";
import { hero, howItWorks, REPO_URL, siteFooter, whyItMatters } from "./landing.js";
import { assembleMessages, type Entry, fetchTopicMessages, type IncompleteMessage } from "./mirror.js";
import { FIXED_PROOFS, MAINNET, modelSwapProofs, type Proof, runProof } from "./proofs.js";
import { parseRoute } from "./routes.js";
import {
  type Conflict,
  conflictingFollowUps,
  type EntryCheck,
  type FollowUp,
  followedWait,
  followUpsByWait,
  type Report,
  resolveWait,
  verifyEntries,
  type WaitResolution,
  type WaitStatus,
} from "./verify.js";

type State = {
  network: Network;
  topicId: string;
  agentAccount: string | null;
  demo: boolean;
  /** true when the visitor opened another topic with ?topic= (their own run). */
  custom: boolean;
  entries: Entry[];
  incomplete: IncompleteMessage[];
  report: Report | null;
  tamperedSequence: number | null;
};

const app = document.getElementById("app")!;
let state: State | null = null;
let loadError: string | null = null;
let customTopic = false;
/** ?network=mainnet without ?topic: Amber's own mainnet topic, chosen with the network switch. */
const amberMainnetMode = (() => {
  const q = new URLSearchParams(location.search);
  return !q.get("topic") && q.get("network") === "mainnet";
})();
/** The page URL for a network, keeping the current view when it exists on both. */
function networkHref(network: Network): string {
  const route = parseRoute(location.hash);
  const hash = route.view === "receipt" || route.view === "home" ? "#/decisions" : location.hash || "#/decisions";
  if (network === "testnet") return `/${route.view === "home" ? "#/" : hash}`;
  return `/?network=mainnet${hash}`;
}
/** Mobile nav: open or closed. Closed on every navigation. */
let menuOpen = false;
/** Decisions list filter by outcome; null = all. */
let outcomeFilter: string | null = null;
/** Amber's mainnet topic, read and verified alongside the testnet one. null until read. */
let mainnet: { entries: Entry[]; report: Report } | null = null;
let mainnetError: string | null = null;
/** Results of the "try to fake this receipt" buttons, per receipt sequence. */
const tamperResults = new Map<number, { label: string; problems: string[] }>();
/** Live mirror-node check of each proof, keyed by its mirror URL: undefined = not started, "pending", a confirmation, or null. */
const proofResults = new Map<string, string | null | "pending">();

// ---------- small view helpers ----------

function kvTable(rows: [string, Child][]): HTMLElement {
  return h(
    "table",
    { class: "kv" },
    ...rows.map(([k, v]) => h("tr", {}, h("th", {}, k), h("td", {}, v))),
  );
}

function objectTable(obj: Record<string, unknown>): HTMLElement {
  return kvTable(Object.entries(obj).map(([k, v]) => [k, inlineValue(v)]));
}

function section(title: string, ...body: Child[]): HTMLElement {
  return h("section", { class: "card" }, h("h2", {}, title), ...body);
}

// ---------- load ----------

async function load(): Promise<void> {
  // Name each key: passing import.meta.env whole makes Vite inline every
  // VITE_* variable of the build (including ones the host injects).
  // ?topic=0.0.x (and optionally &network=mainnet, &agent=0.0.y) opens any receipts topic with the
  // same verification: a judge who ran the agent with their own account can check their own receipts.
  const q = new URLSearchParams(location.search);
  const custom = q.get("topic");
  if (custom && !/^0\.0\.\d+$/.test(custom)) throw new Error(`?topic= must look like 0.0.12345 (got ${custom})`);
  const cfg = amberMainnetMode
    ? readConfig({ VITE_AMBER_NETWORK: "mainnet", VITE_AMBER_TOPIC_ID: MAINNET.topic, VITE_AMBER_AGENT_ACCOUNT: MAINNET.agent })
    : readConfig({
        VITE_AMBER_NETWORK: custom ? (q.get("network") ?? "testnet") : import.meta.env.VITE_AMBER_NETWORK,
        VITE_AMBER_TOPIC_ID: custom ?? import.meta.env.VITE_AMBER_TOPIC_ID,
        VITE_AMBER_AGENT_ACCOUNT: custom ? (q.get("agent") ?? undefined) : import.meta.env.VITE_AMBER_AGENT_ACCOUNT,
      });
  customTopic = !!custom;
  if (cfg.topicId) {
    const messages = await fetchTopicMessages(cfg.mirror, cfg.topicId);
    const { entries, incomplete } = assembleMessages(messages);
    state = {
      network: cfg.network,
      topicId: cfg.topicId,
      agentAccount: cfg.agentAccount,
      demo: false,
      custom: !!custom,
      entries,
      incomplete,
      report: null,
      tamperedSequence: null,
    };
    return;
  }
  if (import.meta.env.DEV) {
    // Dev only: tree-shaken out of production builds.
    const { makeFixtures } = await import("./fixtures.js");
    const fx = await makeFixtures();
    const { entries, incomplete } = assembleMessages(fx.messages);
    state = {
      network: cfg.network,
      topicId: fx.topicId,
      agentAccount: fx.agentAccount,
      demo: true,
      custom: false,
      entries,
      incomplete,
      report: null,
      tamperedSequence: fx.tamperedSequence,
    };
    return;
  }
  throw new Error("No HCS topic configured (VITE_AMBER_TOPIC_ID).");
}

function runVerify(): void {
  if (!state) return;
  state.report = verifyEntries(state.entries, state.agentAccount);
  render();
}

// ---------- screens ----------

function topNav(): HTMLElement {
  return h(
    "nav",
    { class: "topnav" },
    h(
      "a",
      { href: "#/", class: "brand" },
      h("img", { class: "logo", src: "/amber-logo.svg", alt: "", width: "22", height: "30" }),
      h("span", {}, "Amber"),
    ),
    h(
      "button",
      { type: "button", class: "menu-toggle", id: "menu-toggle", "aria-expanded": String(menuOpen), "aria-controls": "topnav-links", "aria-label": menuOpen ? "Close menu" : "Open menu" },
      h("span", { class: "bar", "aria-hidden": "true" }),
      h("span", { class: "bar", "aria-hidden": "true" }),
      h("span", { class: "bar", "aria-hidden": "true" }),
    ),
    h(
      "div",
      { class: `topnav-links${menuOpen ? " open" : ""}`, id: "topnav-links" },
      customTopic
        ? h(
            "span",
            { class: `net-pill${state?.network === "mainnet" ? " mainnet" : ""}`, title: "You opened another topic with ?topic=." },
            h("span", { class: "dot", "aria-hidden": "true" }),
            `Your topic on Hedera ${state?.network ?? "testnet"}`,
          )
        : h(
            "div",
            { class: "net-switch", role: "group", "aria-label": "Network" },
            ...(["testnet", "mainnet"] as const).map((n) => {
              const active = (amberMainnetMode ? "mainnet" : "testnet") === n;
              return h(
                "a",
                {
                  href: networkHref(n),
                  class: `net-opt net-opt-${n}${active ? " on" : ""}`,
                  ...(active ? { "aria-current": "true" } : {}),
                  title: n === "mainnet" ? `Amber's mainnet topic ${MAINNET.topic}` : "Amber's testnet topic, where it has run longest",
                },
                h("span", { class: "dot", "aria-hidden": "true" }),
                n === "testnet" ? "Testnet" : "Mainnet",
              );
            }),
          ),
      h("a", { href: "#/decisions" }, "Decisions"),
      h("a", { href: "#/proof" }, "Proof"),
      ext(REPO_URL, "GitHub"),
    ),
  );
}

function topicLink(): Child {
  if (!state) return null;
  return state.demo
    ? h("span", {}, "Demo topic ", mono(state.topicId))
    : ext(hashscanTopicUrl(state.network, state.topicId), `HCS topic ${state.topicId} on HashScan`);
}

/** Where the data comes from; shown above the list and the receipt pages. */
function sourceLine(): HTMLElement | null {
  const s = state;
  if (!s) return null;
  return h(
    "div",
    { class: "source-block" },
    h(
      "p",
      { class: "source" },
      s.demo ? "Demo topic " : "HCS topic ",
      s.demo ? mono(s.topicId) : ext(hashscanTopicUrl(s.network, s.topicId), s.topicId),
      ` on ${s.network}`,
      s.agentAccount ? " - agent account " : "",
      s.agentAccount ? mono(s.agentAccount) : "",
    ),
    s.custom
      ? h(
          "p",
          { class: "notice" },
          `You opened topic ${s.topicId} with ?topic=. The same checks run on it, in your browser`,
          s.agentAccount ? "." : " (add &agent=0.0.x to also check who paid for each message).",
          " ",
          h("a", { href: "/" }, "Back to Amber's topic"),
        )
      : null,
    s.demo
      ? h(
          "p",
          { class: "notice" },
          "Demo data: these receipts were generated and signed in your browser with a throwaway key, " +
            `then receipt #${s.tamperedSequence} was edited after signing. Press Verify to catch it.`,
        )
      : null,
  );
}

function summary(): HTMLElement {
  const s = state!;
  const r = s.report;
  const receipts = s.entries.filter((e) => e.receipt).length;
  const failed = r ? [...r.checks.values()].filter((c) => !c.ok).length : 0;
  let verdict: HTMLElement;
  if (!r) {
    verdict = h("span", { class: "verdict pending" }, "Not verified yet");
  } else if (receipts === 0) {
    verdict = h("span", { class: "verdict pending" }, "No receipts on this topic yet");
  } else if (r.ok) {
    verdict = h("span", { class: "verdict pass" }, `PASS - all ${receipts} receipts checked in your browser just now: hashes, signatures and chain links`);
  } else {
    const parts = [
      failed ? `${failed} receipt${failed === 1 ? "" : "s"} failed` : "",
      r.chain.ok ? "" : "chain broken",
      r.signers.length > 1 ? `${r.signers.length} different signer keys` : "",
    ].filter(Boolean);
    verdict = h("span", { class: "verdict fail" }, `FAIL - ${parts.join(", ")}`);
  }
  return h(
    "div",
    { class: "summary" },
    h("button", { type: "button", id: "verify-all", class: "verify" }, r ? "Verify again" : "Verify all"),
    verdict,
  );
}

function statusCell(check: EntryCheck | undefined): HTMLElement {
  if (!state!.report) return h("td", { class: "status muted" }, "-");
  if (!check) return h("td", { class: "status muted" }, "n/a");
  return h(
    "td",
    { class: `status ${check.ok ? "pass" : "fail"}`, title: problemsOf(check).join("\n") || "all checks pass" },
    check.ok ? "PASS" : "FAIL",
  );
}

/** "claude-opus-5-5" when a live model made the proposal (label model:<id>), else null. */
function modelLabel(r: DecisionReceipt): string | null {
  const l = (r.record.labels ?? []).find((x) => x.startsWith("model:"));
  return l ? l.slice("model:".length) : null;
}

function scriptedTag(): HTMLElement {
  return h(
    "span",
    { class: "tag", title: "The proposal was pre-written for testing, not a live model call." },
    "SCRIPTED",
  );
}

/** Was the paid data worth it? Counted from the receipts where the model decided the purchase. */
function dataPanel(): HTMLElement | null {
  // Same scope as the stats above: both networks, unless another topic was opened with ?topic=.
  const withMainnet = !state!.custom && !!mainnet;
  const st = dataStats(withMainnet ? [...state!.entries, ...mainnet!.entries] : state!.entries);
  if (st.decided === 0) return null;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return h(
    "div",
    { class: "data-panel" },
    h("h3", {}, "Was the paid data worth it?"),
    h(
      "p",
      {},
      `In ${plural(st.decided, "decision", "decisions")}${withMainnet ? ` (${dataStats(state!.entries).decided} testnet + ${dataStats(mainnet!.entries).decided} mainnet)` : ""} the model chose whether an extra quote, sold over x402, was worth buying, before seeing it. `,
      st.bought
        ? `It bought ${plural(st.bought, "time", "times")}, spending ${formatTinybar(st.spentTinybar)}, and the quote changed its proposal in ${st.changed} of ${st.bought}. `
        : "It has not bought yet. ",
      `It skipped ${plural(st.skipped, "time", "times")}`,
      st.skipped ? `; in ${st.skippedWhereRuleBuys} of those a fixed rule (buy when the market is volatile or the trend is flat or weak) would have paid.` : ".",
      st.notBought ? ` ${plural(st.notBought, "purchase was", "purchases were")} wanted but refused by the policy or failed.` : "",
    ),
    h("p", { class: "muted small-note" }, `Recomputed in your browser from the signed receipts on the ${withMainnet ? "mainnet and testnet topics" : "topic"}. The rule's verdict is recomputed from each receipt's own forecast.`),
    exportBar(),
  );
}

/** Download every decision as a grade sheet, built in the browser from the verified receipts. */
function exportBar(): HTMLElement | null {
  if (!state || state.demo) return null;
  return h(
    "div",
    { class: "export-bar" },
    h(
      "span",
      {},
      state.custom
        ? "Download every decision on this topic:"
        : amberMainnetMode
          ? "Download every mainnet decision to grade the agent yourself:"
          : "Download every decision, testnet and mainnet, to grade the agent yourself:",
    ),
    h("button", { type: "button", class: "btn ghost small", "data-export": "csv" }, "CSV"),
    h("button", { type: "button", class: "btn ghost small", "data-export": "json" }, "JSON"),
  );
}

function allExportRows(): ExportRow[] {
  const s = state!;
  const page = `${location.origin}/`;
  const rows = exportRows(s.entries, s.network, s.topicId, s.report, MIRROR_NODES[s.network], s.custom ? `${page}?topic=${s.topicId}&network=${s.network}` : page);
  if (!s.custom && mainnet) {
    rows.push(
      ...exportRows(mainnet.entries, "mainnet", MAINNET.topic, mainnet.report, MIRROR_NODES.mainnet, `${page}?topic=${MAINNET.topic}&network=mainnet&agent=${MAINNET.agent}`),
    );
  }
  return rows;
}

function runExport(kind: string): void {
  if (!state) return;
  const rows = allExportRows();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  if (kind === "csv") {
    download(`amber-decisions-${stamp}.csv`, toCsv(rows), "text/csv;charset=utf-8");
    return;
  }
  const doc = {
    generated_at: new Date().toISOString(),
    note: "Built in the browser from the public Hedera mirror node; every receipt re-checked (hash, signature, chain link, payer) before export.",
    sources: [
      `${MIRROR_NODES[state.network]}/api/v1/topics/${state.topicId}/messages`,
      ...(!state.custom && mainnet ? [`${MIRROR_NODES.mainnet}/api/v1/topics/${MAINNET.topic}/messages`] : []),
    ],
    summary: summarize(rows),
    rows,
  };
  download(`amber-decisions-${stamp}.json`, JSON.stringify(doc, null, 2) + String.fromCharCode(10), "application/json");
}

function dataText(v: DataView): string {
  if (v.choice === "skipped") return `x402 quote: skipped by the model${v.rule === "buy" ? " (a fixed rule would have paid)" : ""}`;
  if (v.choice === "not bought") return "x402 quote: wanted by the model, not bought (refused or failed)";
  const change = v.changed === true ? "it changed the proposal" : v.changed === false ? "same proposal after it" : "no second proposal";
  return `x402 quote: bought by the model, ${change}`;
}

function txLink(tx: string): HTMLElement {
  const s = state!;
  return s.demo ? mono(tx) : ext(hashscanTransactionUrl(s.network, tx), tx);
}

function accountLink(id: string): HTMLElement {
  const s = state!;
  try {
    return s.demo ? mono(id) : ext(hashscanAccountUrl(s.network, id), id);
  } catch {
    return mono(id); // not a 0.0.N id: show it, do not link it
  }
}

const INFO_KNOWN = ["decision", "decidedBy", "reason", "whatWouldChangeMyMind", "costTinybar", "source", "payTo", "settlementTx", "refused", "failed"];

/** decision.infoPurchase: the buy/skip choice and, for x402 purchases, who was paid and how it settled. */
function infoPurchaseTable(ip: Record<string, unknown>): HTMLElement {
  const text = (v: unknown) => (typeof v === "string" ? v : inlineValue(v));
  const rows: [string, Child][] = [];
  if (ip.decision !== undefined) rows.push(["Decision", text(ip.decision)]);
  if (ip.decidedBy !== undefined) rows.push(["Decided by", text(ip.decidedBy)]);
  if (ip.reason !== undefined) rows.push(["Reason", text(ip.reason)]);
  if (ip.whatWouldChangeMyMind !== undefined) rows.push(["What would change its mind", text(ip.whatWouldChangeMyMind)]);
  if (ip.costTinybar !== undefined) rows.push(["Cost", formatTinybar(ip.costTinybar)]);
  if (ip.source !== undefined) rows.push(["Source", text(ip.source)]);
  if (typeof ip.payTo === "string" && ip.payTo) rows.push(["Seller (payTo)", accountLink(ip.payTo)]);
  if (typeof ip.settlementTx === "string" && ip.settlementTx) rows.push(["Settlement", txLink(ip.settlementTx)]);
  if (ip.refused !== undefined) rows.push(["Refused", h("span", { class: "flag" }, text(ip.refused))]);
  if (ip.failed !== undefined) rows.push(["Failed", h("span", { class: "flag" }, text(ip.failed))]);
  for (const [k, v] of Object.entries(ip)) if (!INFO_KNOWN.includes(k)) rows.push([k, inlineValue(v)]);
  return kvTable(rows);
}

function scheduleLink(id: string): HTMLElement {
  const s = state!;
  try {
    return s.demo ? mono(id) : ext(hashscanScheduleUrl(s.network, id), id);
  } catch {
    return mono(id); // not a 0.0.N id: show it, do not link it
  }
}

function executionOf(r: DecisionReceipt): string | null {
  return r.record.execution?.transactionId || null;
}

/** "Swap transaction: <HashScan link>" for receipts that carry record.execution.transactionId. */
function executionLine(r: DecisionReceipt, size: "small" | "big"): HTMLElement | null {
  const tx = executionOf(r);
  if (!tx) return null;
  const s = state!;
  return h(
    "span",
    { class: `exec ${size}` },
    "Swap transaction: ",
    s.demo ? mono(tx) : ext(hashscanTransactionUrl(s.network, tx), size === "small" ? shortHash(tx, 12) : tx),
  );
}

/** Sequence of the receipt whose content_sha256 is `hash`, if it is on this topic. */
function sequenceOf(hash: string): number | null {
  return state!.entries.find((x) => x.receipt?.content_sha256 === hash)?.sequence ?? null;
}

function receiptLink(seq: number): HTMLElement {
  return h("a", { href: `#/r/${seq}` }, `#${seq}`);
}

/** What happened to a WAIT, as a short line with links: "Approved in #7, executed in #9". */
function waitStatusLine(st: WaitStatus): Child[] | null {
  switch (st.kind) {
    case "waiting":
      return null;
    case "executed":
      // Vault mode: the human's approval and the network's execution land in the same SIGNED receipt.
      return st.approvedIn === st.executedIn
        ? ["Approved by a human and executed in ", receiptLink(st.executedIn)]
        : ["Approved in ", receiptLink(st.approvedIn), ", executed in ", receiptLink(st.executedIn)];
    case "approved":
      return ["Approved in ", receiptLink(st.approvedIn)];
    case "rejected":
      return ["Approval rejected in ", receiptLink(st.sequence)];
    case "expired":
      return ["Expired with no approval in ", receiptLink(st.sequence)];
    case "other":
      return [`Follow-up (${st.outcome}) in `, receiptLink(st.sequence)];
  }
}

/** For a follow-up receipt: which WAIT it answers, and how. */
function followLine(r: DecisionReceipt): Child[] | null {
  const wait = followedWait(r);
  if (!wait) return null;
  const seq = sequenceOf(wait);
  const target: Child = seq ? receiptLink(seq) : mono(shortHash(wait, 8), wait);
  const outcome = r.record.decision.outcome;
  if (r.record.approval && (outcome === "ALLOWED" || outcome === "SIGNED")) return ["Approves WAIT ", target];
  if (r.record.approval) return ["Approval for WAIT ", target, " rejected"];
  return ["Follow-up to WAIT ", target];
}

/** The small WAIT/follow-up line under the reason in the list. */
function approvalLine(r: DecisionReceipt, seq: number, followUps: Map<string, FollowUp[]>, conflicts: Map<number, Conflict>): HTMLElement | null {
  if (r.record.decision.outcome === "WAIT") {
    const res = resolveWait(followUps.get(r.content_sha256));
    const parts = waitStatusLine(res.status) ?? [];
    for (const c of res.conflicting) parts.push(parts.length ? " · " : "", "conflicting follow-up ", receiptLink(c));
    return parts.length ? h("span", { class: "exec small" }, ...parts) : null;
  }
  const conflict = conflicts.get(seq);
  if (conflict) {
    return h("span", { class: "exec small warn" }, "Conflicting follow-up to WAIT ", receiptLink(conflict.waitSequence));
  }
  const parts = followLine(r);
  return parts ? h("span", { class: "exec small" }, ...parts) : null;
}

/** "#29 (executed in #32)": the receipts that settled a WAIT. */
function settledText(res: WaitResolution): Child[] {
  const [first, second] = res.settledBy;
  if (first === undefined) return ["-"];
  const out: Child[] = [receiptLink(first)];
  if (second !== undefined) out.push(" (executed in ", receiptLink(second), ")");
  return out;
}

/** Plain-text warning on a later follow-up that contradicts how its WAIT was settled. */
function conflictNotice(doc: DecisionReceipt, conflict: Conflict): HTMLElement {
  let signedOk = false;
  try {
    signedOk = verifyReceipt(doc).ok;
  } catch {
    signedOk = false;
  }
  const cause = KNOWN_CAUSES[doc.content_sha256];
  return h(
    "div",
    { class: "notice warn" },
    h("strong", {}, "Conflicting follow-up. "),
    "WAIT ",
    receiptLink(conflict.waitSequence),
    " was already settled by ",
    ...settledText(conflict.resolution),
    ". ",
    signedOk
      ? "This later receipt is validly signed but its statement is wrong"
      : "This later receipt also contradicts that settlement",
    cause ? `; cause: ${cause}.` : ".",
    cause ? h("span", { class: "muted" }, " (team note)") : null,
  );
}

function decisionsTable(entries: Entry[]): HTMLElement {
  const s = state!;
  const approvals = followUpsByWait(s.entries);
  const conflicts = conflictingFollowUps(s.entries);
  const rows = entries.map((e) => {
    const r = e.receipt;
    const check = s.report?.checks.get(e.sequence);
    const open = `#/r/${e.sequence}`;
    return h(
      "tr",
      { class: check && !check.ok ? "row-fail" : "" },
      h("td", {}, h("a", { href: open }, `#${e.sequence}`)),
      h("td", { class: "nowrap col-time" }, formatTime(e.consensusTimestamp)),
      h(
        "td",
        { class: "outcome" },
        r ? badge(r.record.decision.outcome) : h("span", { class: "badge tone-neutral" }, "NOT A RECEIPT"),
        r && isScripted(r.record.labels) ? scriptedTag() : null,
        r && modelLabel(r) ? h("span", { class: "tag model", title: `Proposed by ${modelLabel(r)}, a live model call` }, "CLAUDE") : null,
      ),
      h(
        "td",
        { class: "num col-amount" },
        r ? `${formatAmount(r.record.intent.amount, r.record.intent.decimals)} ${r.record.intent.asset}` : "-",
      ),
      h(
        "td",
        { class: "reason" },
        r ? (r.record.decision.reason ?? "-") : (e.error ?? ""),
        r ? executionLine(r, "small") : null,
        r ? approvalLine(r, e.sequence, approvals, conflicts) : null,
        r && dataView(r) && r.record.decision.outcome !== "SIGNED" ? h("span", { class: "data-line" }, dataText(dataView(r)!)) : null,
      ),
      statusCell(check),
      h("td", {}, s.demo ? h("span", { class: "muted" }, "demo") : ext(hashscanMessageUrl(s.network, e.consensusTimestamp), "HashScan")),
    );
  });
  const heads: [string, string][] = [
    ["#", ""],
    ["Time", "col-time"],
    ["Outcome", ""],
    ["Amount", "col-amount"],
    ["Rule / reason", ""],
    ["Verify", ""],
    ["Proof", ""],
  ];
  return h(
    "div",
    { class: "table-wrap" },
    h(
      "table",
      { class: "decisions" },
      h("thead", {}, h("tr", {}, ...heads.map(([t, c]) => h("th", c ? { class: c } : {}, t)))),
      h("tbody", {}, ...rows),
    ),
  );
}

function listView(): HTMLElement {
  const s = state!;
  return h(
    "main",
    { class: "page" },
    h("h1", { class: "page-title" }, "Decisions"),
    sourceLine(),
    summary(),
    dataPanel(),
    s.incomplete.length
      ? h("p", { class: "notice" }, `${s.incomplete.length} message(s) still waiting for chunks; they will appear once complete.`)
      : null,
    s.entries.length === 0 ? h("p", { class: "muted" }, "No decisions on this topic yet.") : outcomeChips(),
    s.entries.length === 0
      ? null
      : decisionsTable([...s.entries].reverse().filter((e) => !outcomeFilter || e.receipt?.record.decision.outcome === outcomeFilter)),
  );
}

/** Filter chips for the decisions list: one per outcome present on the topic, with its count. */
function outcomeChips(): HTMLElement {
  const counts = new Map<string, number>();
  for (const e of state!.entries) {
    const o = e.receipt?.record.decision.outcome;
    if (o) counts.set(o, (counts.get(o) ?? 0) + 1);
  }
  const order = ["ALLOWED", "SIGNED", "HOLD", "DENY", "WAIT", "EXPIRED", "MALFORMED", "ENGINE_ERROR"];
  const chip = (value: string | null, label: string) =>
    h(
      "button",
      { type: "button", class: `chip-filter${outcomeFilter === value ? " on" : ""}`, "data-outcome": value ?? "", "aria-pressed": String(outcomeFilter === value) },
      label,
    );
  return h(
    "div",
    { class: "chip-filters", role: "group", "aria-label": "Filter by outcome" },
    chip(null, `All ${state!.entries.length}`),
    ...order.filter((o) => counts.has(o)).map((o) => chip(o, `${o} ${counts.get(o)}`)),
  );
}

/** Link to a receipt on its own network (mainnet receipts open in mainnet mode). */
function receiptHref(network: Network, seq: number): string {
  if (network === "mainnet" && !amberMainnetMode) return `/?network=mainnet#/r/${seq}`;
  if (network === "testnet" && amberMainnetMode) return `/#/r/${seq}`;
  return `#/r/${seq}`;
}

type NetEntry = { e: Entry; network: Network; all: Entry[] };

/** Receipts from both of Amber's topics, without self-tests and known conflicting follow-ups. */
function usableBoth(): NetEntry[] {
  const out: NetEntry[] = [];
  const add = (entries: Entry[], network: Network) => {
    const conflicts = conflictingFollowUps(entries);
    for (const e of entries) {
      if (e.receipt && !(e.receipt.record.labels ?? []).includes("selftest") && !conflicts.has(e.sequence)) out.push({ e, network, all: entries });
    }
  };
  if (state) add(state.entries, state.network);
  if (mainnet && !amberMainnetMode) add(mainnet.entries, "mainnet");
  return out;
}

/** The best real example of an outcome: a decision by Claude, mainnet first, newest first. */
function bestOf(outcome: string): NetEntry | undefined {
  const of = usableBoth().filter((x) => x.e.receipt!.record.decision.outcome === outcome);
  const score = (x: NetEntry) => (modelLabel(x.e.receipt!) ? 2 : 0) + (x.network === "mainnet" ? 1 : 0);
  return [...of].sort((a, b) => score(b) - score(a) || b.e.sequence - a.e.sequence)[0];
}

/** One real receipt per outcome, so every path (including refusals) can be opened in one click. */
function everyOutcome(): HTMLElement | null {
  const s = state;
  if (!s || s.demo || customTopic) return null;
  const blurb: Record<string, string> = {
    ALLOWED: "Within every limit: the policy let it through.",
    SIGNED: "The allowed swap was signed, sent and executed on Hedera.",
    HOLD: "The model chose not to act; it still leaves a receipt.",
    DENY: "The policy refused the proposal. Nothing was signed.",
    WAIT: "Above the approval threshold: it waits for a human.",
    MALFORMED: "The model's answer was unusable: recorded, not executed.",
  };
  const cards = Object.keys(blurb)
    .map((o) => [o, bestOf(o)] as const)
    .filter(([, x]) => !!x)
    .map(([o, x]) => {
      const { e, network, all } = x!;
      const r = e.receipt!;
      const follow =
        o === "WAIT"
          ? (() => {
              const st = resolveWait(followUpsByWait(all).get(r.content_sha256)).status;
              const parts = waitStatusLine(st);
              // Plain text: the card itself is a link, and links must not nest.
              return parts ? h("span", { class: "outcome-follow" }, h("span", {}, ...parts).textContent ?? "") : null;
            })()
          : null;
      return h(
        "a",
        { class: `outcome-card tone-border-${outcomeTone(o)}`, href: receiptHref(network, e.sequence) },
        h(
          "span",
          { class: "outcome-card-head" },
          badge(o),
          modelLabel(r) ? h("span", { class: "tag model" }, "CLAUDE") : isScripted(r.record.labels) ? h("span", { class: "tag" }, "SCRIPTED") : null,
          h("span", { class: `net net-${network}` }, network),
          h("span", { class: "outcome-seq" }, `#${e.sequence}`),
        ),
        h("span", { class: "outcome-blurb" }, blurb[o]!),
        h("span", { class: "outcome-reason" }, r.record.decision.reason ?? ""),
        follow,
      );
    });
  if (!cards.length) return null;
  return h(
    "section",
    { class: "band outcomes", id: "outcomes" },
    h("h2", { class: "section-title" }, "Every outcome is on the record"),
    h(
      "p",
      { class: "section-lead" },
      "Refusals and waits get a signed receipt too, not only the trades. One real receipt per outcome, a decision by Claude " +
        "where there is one, mainnet first; click one to open it and verify it. SCRIPTED marks a pre-written test proposal.",
    ),
    h("div", { class: "outcome-grid" }, ...cards),
    h("p", { class: "more" }, h("a", { href: "#/decisions" }, "Filter all decisions by outcome ->")),
  );
}

const LIVE_LIMIT = 5;

/** The real topic, read now from the mirror node, with the same Verify as the list. */
function liveProof(): HTMLElement {
  const intro = h(
    "p",
    { class: "section-lead" },
    "The latest receipts on the testnet topic, where the agent has run longest, read just now from the public mirror node " +
      "and verified in your browser: every hash, signature and chain link.",
  );
  const wrap = (...body: Child[]) =>
    h("section", { class: "band live", id: "live" }, h("h2", { class: "section-title" }, "On Hedera testnet: the latest receipts"), intro, ...body);

  if (!state) {
    return wrap(
      loadError
        ? h("p", { class: "notice error" }, `Could not read the topic: ${loadError}`)
        : h("p", { class: "muted loading" }, "Reading the topic from the mirror node..."),
    );
  }
  const s = state;
  const receipts = s.entries.filter((e) => e.receipt);
  const latest = [...s.entries].reverse().slice(0, LIVE_LIMIT);
  // Say so when every receipt so far is a self-test, so the section never overstates.
  const onlySelfTests =
    receipts.length > 0 && receipts.every((e) => e.receipt!.record.labels?.includes("selftest"));
  return wrap(
    sourceLine(),
    onlySelfTests
      ? h(
          "p",
          { class: "notice" },
          "So far these are self-test receipts that prove the sign, hash and HCS path end to end. " +
            "The agent's own decisions will appear here as its loop lands.",
        )
      : null,
    summary(),
    s.entries.length === 0 ? h("p", { class: "muted" }, "No decisions on this topic yet.") : decisionsTable(latest),
    h(
      "p",
      { class: "more" },
      h("a", { href: "#/decisions" }, s.entries.length > LIVE_LIMIT ? `See all ${s.entries.length} decisions ->` : "Open the decisions page ->"),
    ),
  );
}

/** The model's latest reasoning on the topic: what it chose about paid data and why, before acting. */
function latestThinking(): HTMLElement {
  const wrap = (...body: Child[]) =>
    h("section", { class: "band thinking", id: "thinking" }, h("h2", { class: "section-title" }, "Its latest reasoning, on chain"), ...body);
  if (!state) {
    return wrap(
      loadError
        ? h("p", { class: "notice error" }, `Could not read the topic: ${loadError}`)
        : h("p", { class: "muted loading" }, "Reading the topic from the mirror node..."),
    );
  }
  // The newest decision by the model on either network. A SIGNED receipt is the execution of an
  // earlier decision, so the decision itself is shown.
  const candidates = usableBoth().filter((x) => x.e.receipt!.record.decision.outcome !== "SIGNED" && dataView(x.e.receipt!));
  const newest = candidates.sort((a, b) => Number(b.e.consensusTimestamp) - Number(a.e.consensusTimestamp))[0];
  if (!newest) return wrap(h("p", { class: "muted" }, "No decision by the model on this topic yet."), dataPanel());
  const last = newest.e;
  const r = last.receipt!;
  const v = dataView(r)!;
  const p = (r.record.decision.proposal ?? {}) as Record<string, unknown>;
  const action = p.action === "swap" ? `swap ${formatTinybar(p.amountTinybar)}` : String(p.action ?? "-");
  const quote = (label: string, text: string | null) =>
    text ? h("div", { class: "quote" }, h("span", { class: "quote-label" }, label), h("blockquote", {}, text)) : null;
  return wrap(
    h(
      "div",
      { class: "thinking-card" },
      h(
        "p",
        { class: "thinking-head" },
        badge(r.record.decision.outcome),
        " ",
        h("span", { class: `net net-${newest.network}` }, newest.network),
        h("a", { href: receiptHref(newest.network, last.sequence) }, `Receipt #${last.sequence}`),
        h("span", { class: "muted" }, ` - ${formatTime(last.consensusTimestamp)} - ${String(p.model ?? "")}`),
      ),
      quote(v.choice === "bought" ? "Why it bought the quote" : v.choice === "skipped" ? "Why it did not buy the quote" : "Why it wanted the quote", v.why),
      quote("What would change its mind", v.whatWouldChangeMyMind),
      h(
        "p",
        { class: "thinking-meta" },
        `Proposal: ${action}`,
        typeof p.confidence === "number" ? `, confidence ${p.confidence}` : "",
        v.rule === "buy" && v.choice === "skipped" ? ". A fixed rule would have paid for the x402 quote here." : ".",
      ),
    ),
    dataPanel(),
  );
}

/** Live counts under the hero, all recomputed from the topic in this browser. */
function liveStats(): HTMLElement {
  const s = state;
  const stat = (value: string, label: string, tone = "") =>
    h("div", { class: `stat ${tone}` }, h("span", { class: "stat-value" }, value), h("span", { class: "stat-label" }, label));
  if (!s) {
    return h("section", { class: "stats", "aria-busy": "true" }, stat("...", "receipts on HCS"), stat("...", "decisions by Claude"), stat("...", "verified in your browser"), stat("...", "swaps executed"), stat("...", "refused by the policy"));
  }
  // Both networks, counted the same way. Mainnet is added only once its topic has been read.
  const main = !s.custom && mainnet ? mainnet : null;
  const all = [...s.entries, ...(main?.entries ?? [])].filter((e) => e.receipt);
  const model = all.filter((e) => modelLabel(e.receipt!) && e.receipt!.record.decision.outcome !== "SIGNED").length;
  const signed = all.filter((e) => e.receipt!.record.decision.outcome === "SIGNED").length;
  // Self-test receipts (labeled selftest) exercised the DENY path before the agent ran; they are not refusals.
  const isDeny = (e: Entry) => e.receipt?.record.decision.outcome === "DENY" && !(e.receipt.record.labels ?? []).includes("selftest");
  const deniedEntries: { e: Entry; network: Network }[] = [
    ...(main?.entries ?? []).filter(isDeny).map((e) => ({ e, network: "mainnet" as Network })),
    ...s.entries.filter(isDeny).map((e) => ({ e, network: s.network })),
  ];
  const signedT = s.entries.filter((e) => e.receipt?.record.decision.outcome === "SIGNED").length;
  const signedM = (main?.entries ?? []).filter((e) => e.receipt?.record.decision.outcome === "SIGNED").length;
  const r = s.report;
  const checks = [...(r?.checks.values() ?? []), ...(main?.report.checks.values() ?? [])];
  const passed = checks.filter((c) => c.ok).length;
  const allOk = !!r && r.ok && (!main || main.report.ok);
  const split = (t: number, m: number) => (main ? ` (${t} testnet + ${m} mainnet)` : " on testnet");
  const tCount = (f: (e: Entry) => boolean) => s.entries.filter((e) => e.receipt && f(e)).length;
  const mCount = (f: (e: Entry) => boolean) => (main?.entries ?? []).filter((e) => e.receipt && f(e)).length;
  const isModelDecision = (e: Entry) => !!modelLabel(e.receipt!) && e.receipt!.record.decision.outcome !== "SIGNED";
  return h(
    "section",
    { class: "stats" },
    stat(String(all.length), `signed receipts on HCS${split(tCount(() => true), mCount(() => true))}`),
    stat(String(model), `decisions by Claude Opus 5.5${split(tCount(isModelDecision), mCount(isModelDecision))}`),
    stat(r ? `${passed}/${all.length}` : "...", "verified in your browser just now", r ? (allOk ? "good" : "bad") : ""),
    stat(String(signed), `swaps executed on Hedera${main ? ` (${signedT} testnet + ${signedM} mainnet)` : " (testnet)"}`),
    h(
      "div",
      { class: "stat" },
      h("span", { class: "stat-value" }, String(deniedEntries.length)),
      h(
        "span",
        { class: "stat-label" },
        "refused by the policy",
        ...(() => {
          // One link per network: the first refusal there, with how many there are.
          const parts: Child[] = [];
          for (const net of ["mainnet", "testnet"] as const) {
            const of = deniedEntries.filter((x) => x.network === net);
            if (!of.length) continue;
            const byModel = of.filter((x) => modelLabel(x.e.receipt!)).length;
            parts.push(
              parts.length ? ", " : ": ",
              h("a", { href: receiptHref(net, of[0]!.e.sequence) }, `${of.length} on ${net}`),
              byModel ? ` (${byModel === of.length ? "all" : byModel} by Claude)` : " (scripted)",
            );
          }
          return parts;
        })(),
      ),
    ),
  );
}

function allProofs(): Proof[] {
  const swaps = [
    ...(mainnet && !amberMainnetMode ? modelSwapProofs(mainnet.entries, "mainnet") : []),
    ...(state && !state.demo ? modelSwapProofs(state.entries, state.network) : []),
  ];
  const fixed = FIXED_PROOFS;
  // Model swaps first: they are the newest and the ones the model made.
  return [...swaps, ...fixed];
}

function startProofChecks(proofs: Proof[]): void {
  for (const p of proofs) {
    if (proofResults.has(p.mirror)) continue;
    proofResults.set(p.mirror, "pending");
    runProof(p).then((res) => {
      proofResults.set(p.mirror, res);
      render();
    });
  }
}

function proofRow(p: Proof): HTMLElement {
  const res = proofResults.get(p.mirror);
  const status =
    res === undefined || res === "pending"
      ? h("span", { class: "check pending" }, "checking the mirror node...")
      : res
        ? h("span", { class: "check pass" }, `Confirmed just now: ${res}`)
        : h("span", { class: "check fail" }, "Could not confirm from the mirror node");
  return h(
    "li",
    { class: "proof" },
    h("span", { class: `net net-${p.network}` }, p.network),
    h(
      "div",
      { class: "proof-body" },
      h("strong", {}, p.claim),
      h("span", { class: "proof-look" }, "Look for: ", p.lookFor),
      h(
        "span",
        { class: "proof-links" },
        ext(p.mirror, "Mirror node JSON"),
        p.explorer ? ext(p.explorer, "HashScan") : null,
        ...(p.receipts ?? []).map((n) => h("a", { href: receiptHref(p.network, n) }, `Receipt #${n}`)),
      ),
    ),
    status,
  );
}

/** Every on-chain claim, with its public record, re-checked live in the browser. */
function proofSection(full: boolean): HTMLElement {
  const proofs = allProofs();
  startProofChecks(proofs);
  const confirmed = proofs.filter((p) => { const r = proofResults.get(p.mirror); return r && r !== "pending"; }).length;
  // The home page shows both networks: three mainnet proofs, then three testnet ones.
  const shown = full ? proofs : [...proofs.filter((p) => p.network === "mainnet").slice(0, 3), ...proofs.filter((p) => p.network === "testnet").slice(0, 3)];
  return h(
    "section",
    { class: "band proofs", id: "proof" },
    h("h2", { class: "section-title" }, "Check every claim yourself"),
    h(
      "p",
      { class: "section-lead" },
      "Each claim below links to the public Hedera record that proves it. This page fetched every one from the " +
        `mirror node just now and checked it: ${confirmed} of ${proofs.length} confirmed. ` +
        "Amber runs on both networks: mainnet holds its first decisions by Claude and the 2-of-2 vault, testnet holds the longer run, the executed swaps and the approval proofs.",
    ),
    h("ol", { class: "proof-list" }, ...shown.map(proofRow)),
    full ? null : h("p", { class: "more" }, h("a", { href: "#/proof" }, `All ${proofs.length} proofs, testnet and mainnet ->`)),
  );
}

function proofView(): HTMLElement {
  return h(
    "main",
    { class: "page" },
    h("h1", { class: "page-title" }, "Proof"),
    h(
      "p",
      { class: "source" },
      "Every link is a public mirror node record: no account and no JavaScript needed to read it. The receipts themselves are checked on the ",
      h("a", { href: "#/decisions" }, "decisions page"),
      ".",
    ),
    proofSection(true),
  );
}

/** Real receipts for the hero animation, one of each kind, from both topics. */
function sealedChips(): SealedChip[] {
  if (!state || state.demo || customTopic) return [];
  const conflicts = conflictingFollowUps(state.entries);
  const label = (e: Entry): string => {
    const r = e.receipt!;
    const o = r.record.decision.outcome;
    const v = dataView(r);
    const what =
      o === "SIGNED" ? "swap executed"
      : o === "ALLOWED" ? "swap allowed"
      : o === "DENY" ? "refused by the policy"
      : o === "WAIT" ? "waits for a human"
      : o === "HOLD" && v?.choice === "skipped" ? "hold, quote skipped"
      : o.toLowerCase();
    const who = modelLabel(r) ? "Claude" : isScripted(r.record.labels) ? "scripted" : "";
    return `#${e.sequence} ${o} · ${what}${who ? ` · ${who}` : ""}`;
  };
  const usable = (entries: Entry[]) =>
    entries.filter((e) => e.receipt && !(e.receipt.record.labels ?? []).includes("selftest") && !conflicts.has(e.sequence));
  const latest = (entries: Entry[], outcome: string, preferModel = true): Entry | undefined => {
    const of = usable(entries).filter((e) => e.receipt!.record.decision.outcome === outcome).reverse();
    return (preferModel ? of.find((e) => modelLabel(e.receipt!)) : undefined) ?? of[0];
  };
  const chip = (e: Entry | undefined, network: "testnet" | "mainnet"): SealedChip | null =>
    e ? { label: label(e), outcome: e.receipt!.record.decision.outcome, network } : null;
  const t = state.entries;
  const m = mainnet?.entries ?? [];
  return [
    // The best example of each kind from either network (Claude first, mainnet first), then the newest receipts.
    ...["SIGNED", "DENY", "WAIT", "HOLD", "ALLOWED"].map((o) => {
      const x = bestOf(o);
      return x ? chip(x.e, x.network) : null;
    }),
    chip(usable(m).at(-1), "mainnet"),
    chip(usable(t).at(-1), "testnet"),
  ]
    .filter((c): c is SealedChip => c !== null)
    // The newest receipt can also be the newest of its kind: show each receipt once.
    .filter((c, i, all) => all.findIndex((x) => x.label === c.label) === i);
}

function mainnetLive(): boolean {
  return !!mainnet && mainnet.entries.some((e) => e.receipt);
}

/** Amber's mainnet receipts, verified in the browser like the testnet ones. Shown only once there are some. */
function mainnetSection(): HTMLElement | null {
  if (customTopic || !mainnet || !mainnetLive()) return null;
  const m = mainnet;
  const receipts = m.entries.filter((e) => e.receipt);
  const passed = [...m.report.checks.values()].filter((c) => c.ok).length;
  const open = "/?network=mainnet#/decisions";
  const rows = [...receipts].reverse().map((e) => {
    const r = e.receipt!;
    const check = m.report.checks.get(e.sequence);
    return h(
      "tr",
      {},
      h("td", {}, h("a", { href: `/?network=mainnet#/r/${e.sequence}` }, `#${e.sequence}`)),
      h("td", { class: "nowrap col-time" }, formatTime(e.consensusTimestamp)),
      h("td", { class: "outcome" }, badge(r.record.decision.outcome), modelLabel(r) ? h("span", { class: "tag model" }, "CLAUDE") : null),
      h("td", { class: "reason" }, r.record.decision.reason ?? "-", dataView(r) ? h("span", { class: "data-line" }, dataText(dataView(r)!)) : null),
      h("td", { class: `status ${check?.ok ? "pass" : "fail"}` }, check?.ok ? "PASS" : "FAIL"),
      h("td", {}, ext(hashscanMessageUrl("mainnet", e.consensusTimestamp), "HashScan")),
    );
  });
  return h(
    "section",
    { class: "band mainnet", id: "mainnet" },
    h("h2", { class: "section-title" }, "On Hedera mainnet"),
    h(
      "p",
      { class: "section-lead" },
      `The same agent runs on mainnet with its own funds and writes to topic ${MAINNET.topic}. `,
      `${receipts.length} receipt${receipts.length === 1 ? "" : "s"} so far, ${passed} of ${receipts.length} verified in your browser just now. `,
      ...mainnetSwapStory(m.entries),
    ),
    h(
      "div",
      { class: "mainnet-kit" },
      mainnetFact(
        "2-of-2 vault",
        `Account ${MAINNET.vault}: a threshold key of the agent and a human. With the agent key alone, nothing leaves it.`,
        `https://mainnet-public.mirrornode.hedera.com/api/v1/accounts/${MAINNET.vault}`,
      ),
      mainnetFact(
        "Token associated by both keys",
        "SAUCE was associated with the vault in a transaction the agent prepared and the human co-signed.",
        "https://mainnet-public.mirrornode.hedera.com/api/v1/transactions/0.0.10977533-1796494415-453848000",
      ),
      mainnetFact(
        "Stricter policy",
        "Every swap waits for a human, at most 0.25 USD per swap and 2 USD per run, one swap per 600 s, x402 data purchases off.",
        `${REPO_URL}/blob/main/agent/src/policy/policy.ts`,
      ),
      mainnetFact(
        "Decisions by Claude",
        `${receipts.filter((e) => modelLabel(e.receipt!) && e.receipt!.record.decision.outcome !== "SIGNED").length} so far, each with its reason for the paid quote, and every refusal and approval in between.`,
        `https://mainnet-public.mirrornode.hedera.com/api/v1/topics/${MAINNET.topic}/messages`,
      ),
    ),
    h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        { class: "decisions" },
        h("thead", {}, h("tr", {}, ...["#", "Time", "Outcome", "Rule / reason", "Verify", "Proof"].map((t) => h("th", t === "Time" ? { class: "col-time" } : {}, t)))),
        h("tbody", {}, ...rows),
      ),
    ),
    h(
      "p",
      { class: "more" },
      h("a", { href: open }, "Open the mainnet topic on the decisions page ->"),
      " ",
      ext(hashscanTopicUrl("mainnet", MAINNET.topic), "Topic on HashScan"),
    ),
  );
}

/** The first mainnet swap, told from its receipts: proposed (WAIT), co-signed, executed (SIGNED). */
function mainnetSwapStory(entries: Entry[]): Child[] {
  const signed = entries.find((e) => e.receipt?.record.decision.outcome === "SIGNED" && e.receipt.record.execution?.scheduleId);
  if (!signed) return ["No mainnet swap yet: every one would have to wait for a human signature in the vault."];
  const sched = signed.receipt!.record.execution!.scheduleId!;
  const wait = entries.find((e) => e.receipt?.record.decision.outcome === "WAIT" && e.receipt.record.execution?.scheduleId === sched);
  const deny = entries.find((e) => e.receipt?.record.decision.outcome === "DENY" && modelLabel(e.receipt));
  return [
    "Its first mainnet swap: Claude proposed it",
    wait ? [" (", h("a", { href: receiptHref("mainnet", wait.sequence) }, `#${wait.sequence}`), ")"] : "",
    ", the vault held it, a human co-signed, and Hedera ran it",
    [" (", h("a", { href: receiptHref("mainnet", signed.sequence) }, `#${signed.sequence}`), ")."],
    deny ? [" When Claude wanted another one seconds later, the policy refused it (", h("a", { href: receiptHref("mainnet", deny.sequence) }, `#${deny.sequence}`), ")."] : "",
  ].flat() as Child[];
}

function mainnetFact(title: string, text: string, href: string): HTMLElement {
  return h("div", { class: "mainnet-fact" }, h("strong", {}, title), h("span", {}, text), ext(href, "See the record"));
}

async function loadMainnet(): Promise<void> {
  // In mainnet mode the primary topic already is mainnet; with ?topic= it is someone else's.
  if (customTopic || amberMainnetMode) return;
  try {
    const { entries } = assembleMessages(await fetchTopicMessages(MIRROR_NODES.mainnet, MAINNET.topic));
    mainnet = { entries, report: verifyEntries(entries, MAINNET.agent) };
  } catch (err) {
    mainnetError = (err as Error).message;
  }
  render();
}

function homeView(): HTMLElement {
  return h("main", { class: "home" }, hero(mainnetLive(), heroArt(sealedChips())), liveStats(), mainnetSection(), latestThinking(), everyOutcome(), howItWorks(), whyItMatters(), proofSection(false), liveProof());
}

/** Edit a copy of the receipt in this browser and run the same verification on it. Nothing is sent anywhere. */
function tamperPanel(e: Entry & { receipt: DecisionReceipt }): HTMLElement {
  const res = tamperResults.get(e.sequence);
  const btn = (id: string, label: string) => h("button", { type: "button", class: "btn ghost small", "data-tamper": id }, label);
  return h(
    "div",
    { class: "tamper" },
    h("h2", {}, "Try to fake this receipt"),
    h(
      "p",
      { class: "muted small-note" },
      "Each button edits a copy of this receipt in your browser, then runs the same check as above. Nothing is sent anywhere.",
    ),
    h(
      "div",
      { class: "tamper-actions" },
      btn("amount", "Change the amount to 1,000 HBAR"),
      btn("reason", "Change the reason"),
      btn("rehash", "Change it and recompute the hash too"),
    ),
    res
      ? h(
          "div",
          { class: `tamper-result ${res.problems.length ? "caught" : "missed"}` },
          h(
            "span",
            { class: "verdict fail" },
            res.problems.length ? "FAIL - the edited copy does not verify" : "WARNING - the edited copy still verifies",
          ),
          h("p", { class: "tamper-edit" }, `Edit: ${res.label}`),
          h(
            "ul",
            { class: "checks" },
            ...res.problems.map((p) => h("li", { class: "fail" }, h("span", { class: "mark" }, "FAIL"), h("span", { class: "detail" }, p))),
          ),
          res.problems.length
            ? h("p", { class: "muted small-note" }, "That is the point: any change to a signed receipt is caught. The real receipt above still passes.")
            : null,
        )
      : null,
    h(
      "p",
      { class: "muted small-note" },
      "A receipt re-signed with a different key would pass this check on its own, but it would show a second signer and break the chain link of the receipt after it; the Verify all check on the decisions page reports both.",
    ),
  );
}

function runTamper(seq: number, kind: string): void {
  const e = state?.entries.find((x) => x.sequence === seq);
  if (!e?.receipt) return;
  const forged = structuredClone(e.receipt) as DecisionReceipt;
  let label = "";
  if (kind === "amount") {
    forged.record.intent.amount = "100000000000";
    label = "amount changed to 1,000 HBAR";
  } else if (kind === "reason") {
    forged.record.decision.reason = "approved by the owner";
    label = 'reason changed to "approved by the owner"';
  } else {
    forged.record.intent.amount = "100000000000";
    forged.content_sha256 = contentHash(forged.record);
    forged.agent.statement = STATEMENT_PREFIX + forged.content_sha256;
    label = "amount changed, hash and statement recomputed to match";
  }
  let problems: string[];
  try {
    problems = verifyReceipt(forged).problems;
  } catch (err) {
    problems = [`could not be checked: ${(err as Error).message}`];
  }
  tamperResults.set(seq, { label, problems });
  render();
}

function problemsOf(c: EntryCheck): string[] {
  const out = [...c.receipt.problems];
  if (c.link === "broken") out.push("record.prev does not point at the previous receipt on the topic");
  if (c.payerIsAgent === false) out.push("message was not paid by the agent account");
  return out;
}

function verifyPanel(e: Entry & { receipt: DecisionReceipt }): HTMLElement {
  const s = state!;
  const check = s.report?.checks.get(e.sequence);
  const button = h("button", { type: "button", id: "verify-one", class: "verify" }, check ? "Verify again" : "Verify this receipt");
  if (!check) return h("div", { class: "verify-panel" }, button, h("span", { class: "verdict pending" }, "Not verified yet"));

  let recomputed = "";
  try {
    recomputed = contentHash(e.receipt.record);
  } catch (err) {
    recomputed = `cannot hash: ${(err as Error).message}`;
  }
  const hashOk = recomputed === e.receipt.content_sha256;
  const sigProblems = check.receipt.problems.filter((p) => /signature|agent\.key|statement/.test(p));
  const other = check.receipt.problems.filter((p) => p !== "content_sha256 does not match the record" && !sigProblems.includes(p));

  const line = (ok: boolean | null, label: string, detail: Child) =>
    h(
      "li",
      { class: ok === null ? "skip" : ok ? "pass" : "fail" },
      h("span", { class: "mark" }, ok === null ? "-" : ok ? "PASS" : "FAIL"),
      h("span", { class: "label" }, label),
      h("span", { class: "detail" }, detail),
    );

  return h(
    "div",
    { class: `verify-panel ${check.ok ? "ok" : "bad"}` },
    button,
    h("span", { class: `verdict ${check.ok ? "pass" : "fail"}` }, check.ok ? "PASS - this receipt is authentic and in place" : "FAIL - this receipt does not match what was signed"),
    h(
      "ul",
      { class: "checks" },
      line(
        hashOk,
        "Content hash",
        h("span", {}, "stated ", mono(shortHash(e.receipt.content_sha256, 10), e.receipt.content_sha256), " / recomputed ", mono(shortHash(recomputed, 10), recomputed)),
      ),
      line(sigProblems.length === 0, "Signature", sigProblems.length ? sigProblems.join("; ") : `signed by ${shortHash(e.receipt.agent.key, 6)}`),
      line(
        check.link === "broken" ? false : check.link === "first" ? null : true,
        "Chain link",
        check.link === "first" ? "first receipt on the topic" : check.link === "ok" ? "prev matches the receipt before it" : "prev does not match the receipt before it",
      ),
      line(check.payerIsAgent, "Paid by agent", check.payerIsAgent === null ? "agent account not configured" : e.payer),
      check.approval
        ? line(
            check.approval.binding ? check.approval.verification.ok : null,
            "Approval",
            check.approval.verification.ok
              ? h(
                  "span",
                  {},
                  `signed by an allowed approver, ${shortHash(e.receipt.record.approval!.by, 6)}, for WAIT `,
                  check.approval.waitSequence ? receiptLink(check.approval.waitSequence) : "-",
                )
              : check.approval.binding
                ? check.approval.verification.problems.join("; ")
                : `rejected, as this receipt records: ${check.approval.verification.problems.join("; ")}`,
          )
        : null,
      ...other.map((p) => line(false, "Format", p)),
    ),
  );
}

/** Detail: the model's data decision, before and after the quote, and what the old rule would have done. */
function dataSection(r: DecisionReceipt): HTMLElement | null {
  const v = dataView(r);
  if (!v) return null;
  const p = (r.record.decision.proposal ?? {}) as Record<string, unknown>;
  const side = (x: unknown): string => {
    if (!x || typeof x !== "object") return "-";
    const o = x as Record<string, unknown>;
    if (o.error) return `call failed: ${String(o.error)}`;
    const amount = o.action === "swap" ? ` ${formatTinybar(o.amountTinybar)}` : "";
    const conf = typeof o.confidence === "number" ? `, confidence ${o.confidence}` : "";
    return `${String(o.action ?? "-")}${amount}${conf}`;
  };
  const yesNo = v.changed === true ? "Yes" : v.changed === false ? "No" : "Nothing to compare";
  return section(
    "x402 quote: was it worth it?",
    kvTable([
      ["Model's choice", v.choice === "bought" ? "Buy (paid)" : v.choice === "skipped" ? "Skip" : "Buy (not paid: refused or failed)"],
      ["Why", v.why ?? "-"],
      ["What would change its mind", v.whatWouldChangeMyMind ?? "-"],
      ["A fixed rule would", v.rule ? (v.rule === "buy" ? "Buy" : "Skip") : "-"],
      ["Proposal before the data", side(p.beforeData)],
      ["Proposal after the data", p.afterData ? side(p.afterData) : "-"],
      ["The data changed the proposal", yesNo],
      ["Cost", formatTinybar(v.costTinybar)],
    ]),
  );
}

function detailView(seq: number): HTMLElement {
  const s = state!;
  const idx = s.entries.findIndex((x) => x.sequence === seq);
  const e = s.entries[idx];
  const back = h("p", {}, h("a", { href: "#/decisions" }, "<- All decisions"));
  if (!e) return h("main", { class: "page" }, back, h("p", {}, `No message #${seq} on this topic.`));
  if (!e.receipt) {
    return h("main", { class: "page" }, back, section(`Message #${seq}`, h("p", {}, e.error ?? ""), h("pre", {}, e.text ?? "")));
  }
  const withReceipt = e as Entry & { receipt: DecisionReceipt };
  const rec = e.receipt.record;
  const d = rec.decision;
  const execution = rec.execution;
  const resolution = d.outcome === "WAIT" ? resolveWait(followUpsByWait(s.entries).get(e.receipt.content_sha256)) : null;
  const status = resolution?.status ?? null;
  const statusParts = status ? waitStatusLine(status) : null;
  const conflict = conflictingFollowUps(s.entries).get(seq) ?? null;
  const follow = followLine(e.receipt);
  const waitSeq = rec.approval?.wait ? sequenceOf(rec.approval.wait) : null;
  const prevEntry = s.entries.slice(0, idx).reverse().find((x) => x.receipt);
  const nextEntry = s.entries.slice(idx + 1).find((x) => x.receipt);

  const nav = h(
    "p",
    { class: "nav" },
    prevEntry ? h("a", { href: `#/r/${prevEntry.sequence}` }, `<- #${prevEntry.sequence}`) : h("span", {}, ""),
    h("a", { href: "#/decisions" }, "All decisions"),
    nextEntry ? h("a", { href: `#/r/${nextEntry.sequence}` }, `#${nextEntry.sequence} ->`) : h("span", {}, ""),
  );

  return h(
    "main",
    { class: "page" },
    nav,
    sourceLine(),
    h(
      "div",
      { class: "detail-head" },
      h("div", { class: "badges" }, badge(d.outcome), isScripted(rec.labels) ? scriptedTag() : null),
      h("h1", {}, `Decision #${seq}`),
      h("p", { class: "reason big" }, d.reason ?? ""),
      h("p", { class: "muted" }, formatTime(e.consensusTimestamp)),
      statusParts
        ? h(
            "p",
            { class: `outcome-note tone-${status!.kind === "executed" || status!.kind === "approved" ? "good" : "neutral"}` },
            ...statusParts,
            ".",
          )
        : h("p", { class: `outcome-note tone-${outcomeTone(d.outcome)}` }, outcomeNote(d.outcome)),
      conflict ? conflictNotice(e.receipt, conflict) : follow ? h("span", { class: "exec big" }, ...follow) : null,
      resolution?.conflicting.length
        ? h(
            "p",
            { class: "notice warn" },
            resolution.conflicting.length === 1 ? "A conflicting later receipt exists: " : "Conflicting later receipts exist: ",
            ...resolution.conflicting.flatMap((c, i) => (i ? [", ", receiptLink(c)] : [receiptLink(c)])),
            ". The first follow-up above is what settled this WAIT.",
          )
        : null,
      executionLine(e.receipt, "big"),
      d.outcome === "WAIT" && execution?.scheduleId
        ? h("span", { class: "exec big" }, "Held in Hedera schedule: ", scheduleLink(execution.scheduleId))
        : null,
      isScripted(rec.labels)
        ? h("p", { class: "notice" }, "Scripted: the proposal in this receipt was pre-written for testing, not a live model call.")
        : null,
    ),
    verifyPanel(withReceipt),
    tamperPanel(withReceipt),
    h(
      "div",
      { class: "grid" },
      section(
        "Rule applied",
        kvTable([
          ["Outcome", badge(d.outcome)],
          ["Reason", d.reason ?? "-"],
          ["Policy version", d.policyVersion ?? "-"],
          ["Policy hash", d.policyHash ? mono(shortHash(d.policyHash, 10), d.policyHash) : "-"],
        ]),
      ),
      section(
        "Intent",
        kvTable([
          ["Amount", `${formatAmount(rec.intent.amount, rec.intent.decimals)} ${rec.intent.asset}`],
          ["Method", rec.intent.method],
          ["To", rec.intent.to],
          ["From", mono(shortHash(rec.intent.from, 6), rec.intent.from)],
          ["Network", rec.intent.network],
          ["Nonce", rec.intent.nonce],
        ]),
      ),
      dataSection(e.receipt),
      d.proposal ? section("Model proposal", objectTable(d.proposal)) : null,
      d.forecast ? section("Forecast", objectTable(d.forecast)) : null,
      d.infoPurchase
        ? section(
            "Info purchase",
            infoPurchaseTable(d.infoPurchase),
          )
        : null,
      d.approvers
        ? section(
            "Allowed approvers",
            h("p", { class: "muted small-note" }, "Signed into this WAIT from the policy: only these keys can approve it."),
            kvTable(d.approvers.map((a, i) => [`Approver ${i + 1}`, mono(shortHash(a, 6), a)] as [string, Child])),
          )
        : null,
      rec.approval
        ? section(
            "Human approval",
            kvTable([
              [
                "Approves",
                rec.approval.wait
                  ? waitSeq
                    ? h("span", {}, "WAIT ", receiptLink(waitSeq))
                    : h("span", {}, mono(shortHash(rec.approval.wait, 10), rec.approval.wait), " (not on this topic)")
                  : "-",
              ],
              ["By", mono(shortHash(rec.approval.by, 6), rec.approval.by)],
              ["At", rec.approval.at],
              ["Signature", mono(shortHash(rec.approval.signature, 10), rec.approval.signature)],
              ...(rec.approval.scheduleSignTx
                ? ([["Signed on-chain", txLink(rec.approval.scheduleSignTx)]] as [string, Child][])
                : []),
            ]),
          )
        : null,
      execution && (execution.transactionId || execution.scheduleId || execution.consensusTimestamp)
        ? section(
            "Execution",
            kvTable([
              ...(execution.transactionId ? ([["Transaction", txLink(execution.transactionId)]] as [string, Child][]) : []),
              ...(execution.scheduleId ? ([["Hedera schedule", scheduleLink(execution.scheduleId)]] as [string, Child][]) : []),
              ...(execution.consensusTimestamp ? ([["Consensus time", execution.consensusTimestamp]] as [string, Child][]) : []),
            ]),
          )
        : null,
      section(
        "Chain",
        kvTable([
          ["content_sha256", mono(shortHash(e.receipt.content_sha256, 10), e.receipt.content_sha256)],
          [
            "prev",
            rec.prev
              ? prevEntry
                ? h("span", {}, mono(shortHash(rec.prev, 10), rec.prev), " ", h("a", { href: `#/r/${prevEntry.sequence}` }, `(#${prevEntry.sequence})`))
                : mono(shortHash(rec.prev, 10), rec.prev)
              : "- (first receipt)",
          ],
          ["Signer", mono(shortHash(e.receipt.agent.key, 6), e.receipt.agent.key)],
          ["Statement", mono(shortHash(e.receipt.agent.statement, 14), e.receipt.agent.statement)],
        ]),
      ),
      section(
        "HCS message",
        kvTable([
          ["Sequence", String(e.sequence)],
          ["Consensus time", e.consensusTimestamp],
          ["Payer", e.payer],
          ["Chunks", String(e.chunks)],
          ["Proof", s.demo ? "demo data, not on HCS" : ext(hashscanMessageUrl(s.network, e.consensusTimestamp), "View on HashScan")],
        ]),
      ),
    ),
    h("details", { class: "raw" }, h("summary", {}, "Raw receipt JSON"), h("pre", {}, JSON.stringify(e.receipt, null, 2))),
  );
}

// ---------- routing ----------

function render(): void {
  const route = parseRoute(location.hash);
  let view: HTMLElement;
  if (route.view === "home" && amberMainnetMode) {
    // The home page already shows both networks; mainnet mode is for the lists and receipts.
    location.replace("/#/");
    return;
  }
  if (route.view === "home") {
    view = homeView();
  } else if (route.view === "proof") {
    view = proofView();
  } else if (!state) {
    view = h(
      "main",
      { class: "page" },
      loadError
        ? h("p", { class: "notice error" }, `Could not load decisions: ${loadError}`)
        : h("p", { class: "muted loading" }, "Loading decisions..."),
    );
  } else {
    view = route.view === "decisions" ? listView() : detailView(route.sequence);
  }
  app.replaceChildren(topNav(), view, siteFooter(topicLink()));
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-export]")) {
    b.addEventListener("click", () => runExport(b.dataset.export ?? ""));
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-outcome]")) {
    b.addEventListener("click", () => {
      outcomeFilter = b.dataset.outcome || null;
      render();
    });
  }
  document.getElementById("menu-toggle")?.addEventListener("click", () => {
    menuOpen = !menuOpen;
    render();
  });
  for (const id of ["verify-all", "verify-one"]) {
    document.getElementById(id)?.addEventListener("click", runVerify);
  }
  if (route.view === "receipt") {
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-tamper]")) {
      b.addEventListener("click", () => runTamper(route.sequence, b.dataset.tamper ?? ""));
    }
  }
}

window.addEventListener("hashchange", () => {
  menuOpen = false;
  render();
  window.scrollTo(0, 0);
});

// The landing renders at once; the live parts fill in when the topic is read.
render();
// Verify as soon as the topic is read: the visitor should not have to press anything to see PASS.
load().then(runVerify, (err: unknown) => {
  loadError = (err as Error).message;
  render();
});
// After load() has read ?topic= (it sets customTopic synchronously), read the mainnet topic too.
void loadMainnet();
