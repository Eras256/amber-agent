export type Route =
  | { view: "home" }
  | { view: "decisions" }
  | { view: "receipt"; sequence: number };

/** "#/" or "" -> home, "#/decisions" -> list, "#/r/12" -> receipt 12; anything else -> home. */
export function parseRoute(hash: string): Route {
  if (hash === "#/decisions") return { view: "decisions" };
  const m = /^#\/r\/(\d{1,15})$/.exec(hash);
  if (m) return { view: "receipt", sequence: Number(m[1]) };
  return { view: "home" };
}
