import { AccountId, Hbar, TokenAssociateTransaction, TokenId, TransactionId, TransferTransaction } from "@hiero-ledger/sdk";
import { describe, expect, it } from "vitest";
import { inspectPrepared, type PreparedAssociate } from "../src/exec/vault-associate.js";

function bytesOf(tx: TokenAssociateTransaction | TransferTransaction): string {
  tx.setTransactionId(TransactionId.generate(AccountId.fromString("0.0.2"))).setNodeAccountIds([AccountId.fromString("0.0.3")]).freeze();
  return Buffer.from(tx.toBytes()).toString("base64");
}
const prepared = (bytesBase64: string, over: Partial<PreparedAssociate> = {}): PreparedAssociate => ({
  network: "testnet",
  vault: "0.0.5000",
  tokens: ["0.0.1183558"],
  transactionId: "x",
  bytesBase64,
  preparedAtMs: 0,
  ...over,
});
const associate = (account: string, tokens: string[]) =>
  bytesOf(new TokenAssociateTransaction().setAccountId(AccountId.fromString(account)).setTokenIds(tokens.map((t) => TokenId.fromString(t))));

describe("inspectPrepared (what the approver is asked to co-sign)", () => {
  it("accepts exactly a TokenAssociate of the vault and token", () => {
    expect(inspectPrepared(prepared(associate("0.0.5000", ["0.0.1183558"])))).toBeInstanceOf(TokenAssociateTransaction);
  });
  it("refuses an associate for another account or other tokens", () => {
    expect(() => inspectPrepared(prepared(associate("0.0.6666", ["0.0.1183558"])))).toThrow(/expected the vault 0.0.5000/);
    expect(() => inspectPrepared(prepared(associate("0.0.5000", ["0.0.999"])))).toThrow(/tokens 0.0.999 differ/);
  });
  it("refuses anything that is not a TokenAssociate, like a transfer out of the vault", () => {
    const drain = bytesOf(
      new TransferTransaction().addHbarTransfer(AccountId.fromString("0.0.5000"), new Hbar(-4)).addHbarTransfer(AccountId.fromString("0.0.6666"), new Hbar(4)),
    );
    expect(() => inspectPrepared(prepared(drain))).toThrow(/not a TokenAssociateTransaction/);
  });
});
