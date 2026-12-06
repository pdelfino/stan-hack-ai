// CONTRACT STUB. Slice: foundation.
import type { D1Like, Db } from "../types";

/**
 * Wraps Cloudflare D1 in the Db interface.
 * all/first/run bind the parameters in order. batch() uses D1's own batch, which runs as one transaction.
 * run() returns the number of changed rows (meta.changes, or 0 when D1 gives none).
 */
export function d1Db(_d1: D1Like): Db {
  throw new Error("not built yet: foundation slice");
}
