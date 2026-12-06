// Shared contracts. Every slice codes against these.

// ---------- database ----------

export type SqlValue = string | number | null;

export interface Statement {
  sql: string;
  params: SqlValue[];
}

/** The only way the app talks to the database. Two adapters exist: D1 (production) and sql.js (tests). */
export interface Db {
  all<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
  first<T>(sql: string, ...params: SqlValue[]): Promise<T | null>;
  run(sql: string, ...params: SqlValue[]): Promise<{ changes: number }>;
  /** All statements or none. */
  batch(statements: Statement[]): Promise<void>;
}

/** The part of Cloudflare D1 the app uses. */
export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  all<T = unknown>(): Promise<{ results: T[] }>;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<{ meta: { changes?: number } }>;
}
export interface D1Like {
  prepare(sql: string): D1StatementLike;
  batch(statements: D1StatementLike[]): Promise<unknown[]>;
}

// ---------- environment and request context ----------

export interface Env {
  DB: D1Like;
  /** HMAC key for the codes. A worker secret, never in the repository. */
  CODE_SECRET: string;
  /** Public origin, such as https://thomas.example.dev. Defaults to the origin of the request. */
  APP_ORIGIN?: string;
  /** Optional. Without it the note to forward comes from a template. */
  OPENROUTER_API_KEY?: string;
  /** Optional. Another model for the note. Unset: DEFAULT_NOTE_MODEL in src/config.ts. */
  OPENROUTER_MODEL?: string;
  /** Optional. How much that model may think before it writes: "none", "low", "medium", "high". Unset: DEFAULT_NOTE_EFFORT. */
  OPENROUTER_EFFORT?: string;
}

/** What the entry point is given. Tests pass a sql.js database, a fixed clock and a fake fetch. */
export interface Deps {
  env: Env;
  db: Db;
  /** Seconds since 1970. */
  now: () => number;
  /** Outbound requests (the model, the link check). */
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  waitUntil: (work: Promise<unknown>) => void;
  /**
   * Optional. One line for the operator's log. Never a key, a name, or a text that a person typed.
   * The entry point sends it to the worker's log. Tests leave it out, or pass their own to read the lines.
   */
  log?: (line: string) => void;
}

export interface Ctx extends Deps {
  /** Public origin without a trailing slash. Build every absolute link from it. */
  origin: string;
  url: URL;
  /** The signed-in person (the cookie), or null. */
  me: Person | null;
}

export type Params = Record<string, string>;
export type Handler = (req: Request, ctx: Ctx, params: Params) => Response | Promise<Response>;

// ---------- rows ----------

/** A row of people, without key_hash. */
export interface Person {
  id: string;
  slug: string;
  name: string;
  public_url: string | null;
  link_checked_at: number | null;
  met_link: string | null;
  is_root: number;
  removed_at: number | null;
  created_at: number;
}

export interface EventRow {
  id: string;
  host_id: string;
  title: string;
  city: string;
  opens_at: number;
  closes_at: number;
  created_at: number;
}

export interface Checkin {
  event_id: string;
  person_id: string;
  created_at: number;
  removed_at: number | null;
}

export interface Stamp {
  id: string;
  event_id: string;
  a_id: string;
  b_id: string;
  pair_key: string;
  created_at: number;
  a_ok_at: number | null;
  b_ok_at: number | null;
  completed_at: number | null;
  expires_at: number | null;
}

export interface Referral {
  id: string;
  stamp_id: string;
  author_id: string;
  subject_id: string;
  slug: string;
  note_raw: string;
  forward_note: string;
  note_source: "model" | "template";
  created_at: number;
}

export interface Visit {
  id: string;
  referral_id: string;
  kind: "open" | "click_offer";
  created_at: number;
}

export interface Flag {
  person_id: string;
  score: number;
  reason: string;
  run_at: number;
}
