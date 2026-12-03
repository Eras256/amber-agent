// Team notes about specific receipts, keyed by content_sha256. The topic is
// append-only, so a receipt that turned out to be wrong stays on it; these
// notes explain why, next to the page's own warning. They never change what
// Verify checks, and they are shown as notes, not as part of the receipt.

/** content_sha256 -> cause of a known wrong receipt. */
export const KNOWN_CAUSES: Readonly<Record<string, string>> = {
  // Testnet topic 0.0.11718389, seq 35: EXPIRED for WAIT #27, which #29/#32 had already settled.
  "023fe52423847bf5317ae7b25e71c4e01d4260ca1caf2eb8939fd344b0d4242a": "a loop state bug, fixed in PR #27",
};
