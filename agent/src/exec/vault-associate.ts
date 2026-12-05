import {
  AccountId,
  type Client,
  Hbar,
  type PrivateKey,
  TokenAssociateTransaction,
  TokenId,
  Transaction,
} from "@hiero-ledger/sdk";

/**
 * Associates the swap token with the 2-of-2 vault, co-signed: the agent
 * prepares and signs a TokenAssociateTransaction for the vault, and the human
 * approver adds the second signature and submits it. Neither key alone can do
 * it, which is the point of the vault.
 *
 * Why not other ways (all seen on testnet): TokenAssociate cannot be
 * scheduled (SCHEDULED_TRANSACTION_NOT_IN_WHITELIST), and a swap into the
 * unassociated vault reverts "Safe token transfer failed!" whatever the gas
 * limit (400k and 600k both failed, using about 97% of the limit).
 *
 * Hedera accepts a signed transaction only within its valid duration (at most
 * 180 s), so the approver must co-sign right after the agent prepares it.
 */
export const ASSOCIATE_VALID_SECONDS = 180;

export type PreparedAssociate = {
  network: "testnet" | "mainnet";
  vault: string;
  tokens: string[];
  transactionId: string;
  bytesBase64: string;
  preparedAtMs: number;
};

export async function prepareVaultAssociate(
  client: Client,
  agentKey: PrivateKey,
  network: "testnet" | "mainnet",
  vault: string,
  tokens: string[],
  nowMs = Date.now(),
): Promise<PreparedAssociate> {
  const tx = new TokenAssociateTransaction()
    .setAccountId(AccountId.fromString(vault))
    .setTokenIds(tokens.map((t) => TokenId.fromString(t)))
    .setMaxTransactionFee(new Hbar(3))
    .setTransactionValidDuration(ASSOCIATE_VALID_SECONDS)
    .freezeWith(client); // payer = the agent's ops account (the client's operator)
  const signed = await tx.sign(agentKey);
  return {
    network,
    vault,
    tokens,
    transactionId: signed.transactionId!.toString(),
    bytesBase64: Buffer.from(signed.toBytes()).toString("base64"),
    preparedAtMs: nowMs,
  };
}

/**
 * Checks that the prepared bytes are exactly a TokenAssociate of the expected
 * vault and tokens before the approver signs them. Returns the transaction.
 */
export function inspectPrepared(p: PreparedAssociate): TokenAssociateTransaction {
  const tx = Transaction.fromBytes(Buffer.from(p.bytesBase64, "base64"));
  if (!(tx instanceof TokenAssociateTransaction)) {
    throw new Error(`prepared bytes are a ${tx.constructor.name}, not a TokenAssociateTransaction`);
  }
  const account = tx.accountId?.toString();
  const tokens = (tx.tokenIds ?? []).map((t) => t.toString()).sort();
  if (account !== p.vault) throw new Error(`prepared associate is for ${account}, expected the vault ${p.vault}`);
  if (JSON.stringify(tokens) !== JSON.stringify([...p.tokens].sort())) {
    throw new Error(`prepared associate tokens ${tokens.join(",")} differ from ${p.tokens.join(",")}`);
  }
  return tx;
}

export async function cosignAndSubmit(
  p: PreparedAssociate,
  approverKey: PrivateKey,
  client: Client,
): Promise<{ status: string; transactionId: string; feeTinybar: string }> {
  const tx = inspectPrepared(p);
  const signed = await tx.sign(approverKey);
  const resp = await signed.execute(client);
  const rec = await resp.getRecord(client);
  return {
    status: rec.receipt.status.toString(),
    transactionId: resp.transactionId.toString(),
    feeTinybar: rec.transactionFee.toTinybars().toString(),
  };
}
