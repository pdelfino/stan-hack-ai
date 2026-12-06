// The database side of make smoke: npx wrangler d1 execute, with every literal checked before it goes in.
import { spawnSync } from "node:child_process";

export type Where = "local" | "remote";

const SAFE = /^[A-Za-z0-9 -]{1,80}$/;

/** A SQL string literal for a value made only of letters, digits, spaces and "-". Anything else throws. */
export function lit(value: string): string {
  if (!SAFE.test(value)) throw new Error(`refused to put an unexpected value in SQL (length ${value.length})`);
  return `'${value}'`;
}

/** A SQL list "('a', 'b')"; "(NULL)" when empty, which matches nothing. */
export function list(values: Iterable<string>): string {
  const items = [...values].map(lit);
  return items.length ? `(${items.join(", ")})` : "(NULL)";
}

/** Runs one or more statements; returns the rows of each statement, in order. */
export function d1(dir: string, where: Where, sql: string): Record<string, unknown>[][] {
  const run = spawnSync("npx", ["wrangler", "d1", "execute", "thomas", `--${where}`, "--json", "--command", sql], {
    cwd: dir,
    env: { ...process.env, CI: "true" },
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    timeout: 120_000,
  });
  const out = run.stdout ?? "";
  const start = out.indexOf("[");
  if (run.status !== 0 || start === -1) {
    // Only the first error line, cut short: never the SQL that was sent.
    const lines = `${run.stderr ?? ""}\n${out}`.split("\n").map((line) => line.trim()).filter(Boolean);
    const first = lines.find((line) => /error/i.test(line)) ?? lines[0] ?? "";
    throw new Error(`wrangler failed (exit ${run.status ?? "none"}): ${first.slice(0, 200)}`);
  }
  const parsed = JSON.parse(out.slice(start)) as { results?: Record<string, unknown>[] }[];
  return parsed.map((statement) => statement.results ?? []);
}
