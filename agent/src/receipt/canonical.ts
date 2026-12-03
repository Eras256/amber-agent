/**
 * Canonical JSON: object keys sorted recursively, no whitespace.
 *
 * The receipt hash is sha256(canonical(record)), so two parties that hold
 * the same record always compute the same hash, whatever key order they
 * built it in. Keys whose value is `undefined` are omitted (an absent field
 * is the same as a missing one). Values JSON cannot represent exactly
 * (NaN, Infinity, bigint, functions) are rejected instead of silently
 * changed.
 */
export function canonical(value: unknown): string {
  return serialize(value, "$");
}

function serialize(value: unknown, path: string): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
    case "boolean":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError(`canonical: non-finite number at ${path}`);
      }
      return JSON.stringify(value);
    case "object":
      if (Array.isArray(value)) {
        return `[${value.map((v, i) => serialize(v, `${path}[${i}]`)).join(",")}]`;
      }
      return serializeObject(value as Record<string, unknown>, path);
    default:
      throw new TypeError(`canonical: unsupported ${typeof value} at ${path}`);
  }
}

function serializeObject(obj: Record<string, unknown>, path: string): string {
  const parts: string[] = [];
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${serialize(v, `${path}.${key}`)}`);
  }
  return `{${parts.join(",")}}`;
}
