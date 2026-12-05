import { AccountId, Hbar, TokenAssociateTransaction, TokenId, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import { describe, expect, it } from "vitest";
import { inspectPrepared, type PreparedAssociate } from "../src/exec/vault-associate.js";

const AGENT = "0.0.2000";
const VAULT = "0.0.5000";
const expected = { vault: VAULT, tokens: ["0.0.1183558"], payer: AGENT };

function bytesOf(tx: TokenAssociateTransaction | TransferTransaction, payer = AGENT): string {
  tx.setTransactionId(TransactionId.generate(AccountId.fromString(payer))).setNodeAccountIds([AccountId.fromString("0.0.3")]).freeze();
  return Buffer.from(tx.toBytes()).toString("base64");
}
// the prepared file claims whatever it wants; the approver checks against its own expectation
const prepared = (bytesBase64: string): PreparedAssociate => ({
  network: "testnet",
  vault: VAULT,
  tokens: ["0.0.1183558"],
  transactionId: "x",
  bytesBase64,
  preparedAtMs: 0,
});
const associate = (account: string, tokens: string[], payer = AGENT) =>
  bytesOf(new TokenAssociateTransaction().setAccountId(AccountId.fromString(account)).setTokenIds(tokens.map((t) => TokenId.fromString(t))), payer);

describe("inspectPrepared (what the approver is asked to co-sign)", () => {
  it("accepts exactly a TokenAssociate of the approver's vault and token, paid by the agent", () => {
    expect(inspectPrepared(prepared(associate(VAULT, ["0.0.1183558"])), expected)).toBeInstanceOf(TokenAssociateTransaction);
  });
  it("refuses an associate for another account or other tokens, even if the file claims otherwise", () => {
    expect(() => inspectPrepared(prepared(associate("0.0.6666", ["0.0.1183558"])), expected)).toThrow(/expected your vault 0.0.5000/);
    expect(() => inspectPrepared(prepared(associate(VAULT, ["0.0.999"])), expected)).toThrow(/tokens 0.0.999 differ/);
  });
  it("refuses an associate paid by the vault (the two signatures would make the vault pay)", () => {
    expect(() => inspectPrepared(prepared(associate(VAULT, ["0.0.1183558"], VAULT)), expected)).toThrow(/paid by 0.0.5000, expected the agent account/);
  });
  it("refuses anything that is not a TokenAssociate, like a transfer out of the vault", () => {
    const drain = bytesOf(
      new TransferTransaction().addHbarTransfer(AccountId.fromString(VAULT), new Hbar(-4)).addHbarTransfer(AccountId.fromString("0.0.6666"), new Hbar(4)),
    );
    expect(() => inspectPrepared(prepared(drain), expected)).toThrow(/not a TokenAssociateTransaction/);
  });
});
