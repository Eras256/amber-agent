import { z } from "zod";

/**
 * Only numbers (and a strict ISO timestamp) from a third-party seller ever
 * reach the model. Free text in the seller's response (descriptions, names,
 * anything else) is dropped, so a seller cannot put instructions into the
 * prompt. The policy still bounds what any proposal can do.
 */
const finite = z.number().finite();
const Quote = z.object({
  price: finite.positive(),
  change1hPct: finite.optional(),
  high1h: finite.positive().optional(),
  low1h: finite.positive().optional(),
  volatility1hAnnualised: finite.nonnegative().optional(),
  samples: z.number().int().nonnegative().optional(),
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)
    .optional(),
});

export type CleanQuote = z.infer<typeof Quote>;

export function cleanQuote(raw: unknown): CleanQuote | null {
  const parsed = Quote.safeParse(raw);
  if (!parsed.success) return null;
  // rebuild from the parsed fields only (zod strips unknown keys; be explicit anyway)
  const q = parsed.data;
  return {
    price: q.price,
    ...(q.change1hPct !== undefined ? { change1hPct: q.change1hPct } : {}),
    ...(q.high1h !== undefined ? { high1h: q.high1h } : {}),
    ...(q.low1h !== undefined ? { low1h: q.low1h } : {}),
    ...(q.volatility1hAnnualised !== undefined ? { volatility1hAnnualised: q.volatility1hAnnualised } : {}),
    ...(q.samples !== undefined ? { samples: q.samples } : {}),
    ...(q.asOf !== undefined ? { asOf: q.asOf } : {}),
  };
}
