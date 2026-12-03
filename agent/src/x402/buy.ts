import { x402Client, x402HTTPClient } from "@x402/core/client";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import type { X402Action } from "../policy/policy.js";

/**
 * Buys one data point over x402 (exact scheme, Hedera), with the policy in
 * the middle: the 402 is decoded first, the policy sees the real price,
 * facilitator fee payer and payee, and only an ALLOWED purchase is signed.
 * The cost and the settlement transaction recorded are the real ones.
 */
export type Gate = (action: X402Action) => { outcome: string; rule: string; reason: string };

export type BuyResult =
  | { status: "free"; data: unknown; source: string }
  | {
      status: "paid";
      data: unknown;
      source: string;
      costTinybar: string;
      payTo: string;
      settlementTx: string | null;
    }
  | { status: "refused"; source: string; costTinybar: string; payTo: string; rule: string; reason: string }
  | { status: "failed"; source: string; reason: string };

export type Payer = {
  accountId: string;
  privateKeyHex: string;
  network: "hedera:testnet" | "hedera:mainnet";
  /** Second layer under the policy: the x402 client itself refuses HBAR payments above this. */
  maxPerPaymentTinybar: string;
};
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function buyData(url: string, payer: Payer, gate: Gate, fetchFn: Fetch = fetch): Promise<BuyResult> {
  const source = url;
  let first: Response;
  try {
    first = await fetchFn(url, { signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    return { status: "failed", source, reason: `seller unreachable: ${(e as Error).message}` };
  }
  if (first.ok) return { status: "free", data: await first.json(), source };
  if (first.status !== 402) return { status: "failed", source, reason: `seller returned HTTP ${first.status}` };

  const signer = createClientHederaSigner(payer.accountId, PrivateKey.fromStringECDSA(payer.privateKeyHex.replace(/^0x/, "")), {
    network: payer.network,
  });
  const client = x402Client.fromConfig({
    schemes: [{ network: payer.network, client: new ExactHederaScheme(signer) }],
    // HBAR is not a default x402 asset; allow it explicitly, capped per payment.
    spendControls: {
      allowedAssets: [{ network: payer.network, asset: "0.0.0", maxAmountPerPayment: payer.maxPerPaymentTinybar }],
    },
  });
  const http = new x402HTTPClient(client);

  let body: unknown;
  try {
    body = await first.json();
  } catch {
    body = undefined;
  }
  const required = http.getPaymentRequiredResponse((h) => first.headers.get(h), body);
  const accept = required.accepts.find(
    (a) => a.scheme === "exact" && a.network === payer.network && a.asset === "0.0.0",
  );
  if (!accept) return { status: "failed", source, reason: "no HBAR exact offer on this network" };
  const feePayer = String((accept.extra as { feePayer?: unknown } | undefined)?.feePayer ?? "");

  const verdict = gate({ kind: "x402", feePayer, payTo: accept.payTo, amountTinybar: accept.amount, resource: url });
  if (verdict.outcome !== "ALLOWED") {
    return { status: "refused", source, costTinybar: "0", payTo: accept.payTo, rule: verdict.rule, reason: verdict.reason };
  }

  const payload = await http.createPaymentPayload({ ...required, accepts: [accept] });
  const paid = await fetchFn(url, {
    headers: http.encodePaymentSignatureHeader(payload),
    signal: AbortSignal.timeout(60_000),
  });
  if (!paid.ok) return { status: "failed", source, reason: `paid request returned HTTP ${paid.status}` };
  let settlementTx: string | null = null;
  try {
    settlementTx = http.getPaymentSettleResponse((h) => paid.headers.get(h)).transaction ?? null;
  } catch {
    settlementTx = null;
  }
  return { status: "paid", data: await paid.json(), source, costTinybar: accept.amount, payTo: accept.payTo, settlementTx };
}
