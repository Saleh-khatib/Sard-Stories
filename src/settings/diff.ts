/** Walking settings by dotted path: listing the fields, reading and writing one, and what changed between two versions. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every field's dotted path, in order. Arrays and the given atomic paths count as one field. */
export function leafPaths(v: unknown, atomic: string[] = [], prefix = ""): string[] {
  if (!isObj(v) || (prefix && atomic.includes(prefix))) return prefix ? [prefix] : [];
  return Object.entries(v).flatMap(([k, x]) => leafPaths(x, atomic, prefix ? `${prefix}.${k}` : k));
}

export function getAt(v: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), v);
}

/** A copy with one field replaced; the original is not changed. */
export function setAt<T>(v: T, path: string, value: unknown): T {
  const [k, ...rest] = path.split(".");
  if (!k || !isObj(v)) return v;
  return { ...v, [k]: rest.length ? setAt(v[k], rest.join("."), value) : value } as T;
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
  }
  return false;
}

/** The fields whose values differ between a and b (ignoring the version number). */
export function changedPaths(a: unknown, b: unknown, atomic: string[] = []): string[] {
  const paths = [...new Set([...leafPaths(a, atomic), ...leafPaths(b, atomic)])].filter((p) => p !== "version");
  return paths.filter((p) => !same(getAt(a, p), getAt(b, p)));
}
