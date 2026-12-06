// The agent's grade sheet: every decision on a topic as rows, built in the browser from
// the receipts read from the mirror node and the same verification the page runs.
// Exported as CSV (for a spreadsheet) or JSON. Nothing is sent anywhere.

import type { DecisionReceipt } from "../../agent/src/receipt/receipt.js";
import type { Network } from "./config.js";
import { dataView } from "./datavalue.js";
import type { Entry } from "./mirror.js";
import type { Report } from "./verify.js";

export type ExportRow = {
  network: Network;
  topic: string;
  sequence: number;
  consensus_timestamp: string;
  outcome: string;
  proposed_by: "claude" | "scripted" | "selftest" | "other";
  model: string;
  proposal_action: string;
  proposal_amount_tinybar: string;
  proposal_confidence: string;
  data_decision: string;
  data_decided_by: string;
  old_rule_would: string;
  data_reason: string;
  what_would_change_its_mind: string;
  data_changed_decision: string;
  data_cost_tinybar: string;
  policy_reason: string;
  policy_hash: string;
  execution_transaction: string;
  schedule_id: string;
  approved_by: string;
  content_sha256: string;
  prev: string;
  verified: "PASS" | "FAIL" | "";
  problems: string;
  mirror_message: string;
  page: string;
};

const s = (v: unknown): string => (v === undefined || v === null ? "" : String(v));

function proposedBy(r: DecisionReceipt): { by: ExportRow["proposed_by"]; model: string } {
  const labels = r.record.labels ?? [];
  const m = labels.find((l) => l.startsWith("model:"));
  if (m) return { by: "claude", model: m.slice("model:".length) };
  if (labels.includes("scripted")) return { by: "scripted", model: "" };
  if (labels.includes("selftest")) return { by: "selftest", model: "" };
  return { by: "other", model: "" };
}

export function exportRows(
  entries: Entry[],
  network: Network,
  topic: string,
  report: Report | null,
  mirrorBase: string,
  pageBase: string,
): ExportRow[] {
  const rows: ExportRow[] = [];
  for (const e of entries) {
    const r = e.receipt;
    if (!r) continue;
    const d = r.record.decision;
    const p = (d.proposal ?? {}) as Record<string, unknown>;
    const ip = (d.infoPurchase ?? {}) as Record<string, unknown>;
    const v = dataView(r);
    const check = report?.checks.get(e.sequence);
    const who = proposedBy(r);
    const problems = check ? [...check.receipt.problems, ...(check.link === "broken" ? ["chain link broken"] : []), ...(check.payerIsAgent === false ? ["not paid by the agent"] : [])] : [];
    rows.push({
      network,
      topic,
      sequence: e.sequence,
      consensus_timestamp: e.consensusTimestamp,
      outcome: d.outcome,
      proposed_by: who.by,
      model: who.model,
      proposal_action: s(p.action),
      proposal_amount_tinybar: s(p.amountTinybar),
      proposal_confidence: s(p.confidence),
      data_decision: s(ip.decision),
      data_decided_by: s(ip.decidedBy),
      old_rule_would: s(v?.rule),
      data_reason: s(ip.reason),
      what_would_change_its_mind: s(ip.whatWouldChangeMyMind),
      data_changed_decision: s(d.dataChangedDecision),
      data_cost_tinybar: s(ip.costTinybar),
      policy_reason: s(d.reason),
      policy_hash: s(d.policyHash),
      execution_transaction: s(r.record.execution?.transactionId),
      schedule_id: s(r.record.execution?.scheduleId),
      approved_by: s(r.record.approval?.by),
      content_sha256: r.content_sha256,
      prev: s(r.record.prev),
      verified: check ? (check.ok ? "PASS" : "FAIL") : "",
      problems: problems.join("; "),
      mirror_message: `${mirrorBase}/api/v1/topics/${topic}/messages/${e.sequence}`,
      page: `${pageBase}#/r/${e.sequence}`,
    });
  }
  return rows;
}

/** RFC 4180 CSV: every field quoted when it holds a comma, quote or line break; quotes doubled. */
export function toCsv(rows: ExportRow[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]!) as (keyof ExportRow)[];
  const cell = (v: unknown) => {
    const t = s(v);
    // A leading = + - @ would be read as a formula by spreadsheets: prefix it with a quote mark.
    const safe = /^[=+\-@]/.test(t) && !/^-?\d/.test(t) ? `'${t}` : t;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}

export type ExportSummary = {
  decisions_by_claude: number;
  skipped_quote: number;
  skipped_where_old_rule_would_buy: number;
  bought_quote: number;
  verified_pass: number;
  verified_fail: number;
};

export function summarize(rows: ExportRow[]): ExportSummary {
  const model = rows.filter((r) => r.proposed_by === "claude" && r.outcome !== "SIGNED");
  return {
    decisions_by_claude: model.length,
    skipped_quote: model.filter((r) => r.data_decision === "skip").length,
    skipped_where_old_rule_would_buy: model.filter((r) => r.data_decision === "skip" && r.old_rule_would === "buy").length,
    bought_quote: model.filter((r) => r.data_decision === "buy" && r.data_cost_tinybar !== "" && r.data_cost_tinybar !== "0").length,
    verified_pass: rows.filter((r) => r.verified === "PASS").length,
    verified_fail: rows.filter((r) => r.verified === "FAIL").length,
  };
}

/** Starts a download of `text` as a file, from the browser; nothing leaves the machine. */
export function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
