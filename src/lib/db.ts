// The database adapter for production. The one for tests (sql.js) is in test/helpers/app.ts.
import type { D1Like, D1StatementLike, Db, SqlValue } from "../types";

/**
 * Wraps Cloudflare D1 in the Db interface.
 * all/first/run bind the parameters in order. batch() uses D1's own batch, which runs as one transaction.
 * run() returns the number of changed rows (meta.changes, or 0 when D1 gives none).
 */
export function d1Db(d1: D1Like): Db {
  const prepare = (sql: string, params: SqlValue[]): D1StatementLike => {
    const statement = d1.prepare(sql);
    return params.length > 0 ? statement.bind(...params) : statement;
  };
  return {
    async all<T>(sql: string, ...params: SqlValue[]): Promise<T[]> {
      const { results } = await prepare(sql, params).all<T>();
      return results ?? [];
    },
    async first<T>(sql: string, ...params: SqlValue[]): Promise<T | null> {
      return (await prepare(sql, params).first<T>()) ?? null;
    },
    async run(sql: string, ...params: SqlValue[]): Promise<{ changes: number }> {
      const result = await prepare(sql, params).run();
      return { changes: result.meta?.changes ?? 0 };
    },
    async batch(statements): Promise<void> {
      if (statements.length === 0) return;
      await d1.batch(statements.map((statement) => prepare(statement.sql, statement.params)));
    },
  };
}

/**
 * True when a write broke a UNIQUE or PRIMARY KEY rule: the error message contains "UNIQUE constraint failed".
 * D1 and SQLite both say it that way (SQLite reports a repeated primary key with the same words).
 */
export function isUniqueViolation(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current !== null && current !== undefined; depth++) {
    const message = typeof current === "string" ? current : (current as { message?: unknown }).message;
    if (typeof message === "string" && message.includes("UNIQUE constraint failed")) return true;
    current = typeof current === "object" ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

/** The columns of a Person: every column of people except key_hash. Never SELECT * from people. */
export const PERSON_COLUMNS = "id, slug, name, public_url, link_checked_at, met_link, is_root, removed_at, created_at";

/** PERSON_COLUMNS for a table alias, for a join: personColumns("p") gives "p.id, p.slug, ...". */
export function personColumns(alias: string): string {
  return PERSON_COLUMNS.split(", ")
    .map((column) => `${alias}.${column}`)
    .join(", ");
}
