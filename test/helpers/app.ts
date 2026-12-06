// CONTRACT STUB. Slice: foundation.
// Every test of a page goes through the real entry point (handle in src/index.ts) with this helper.
import type { Db, Env, EventRow, Person, Stamp } from "../../src/types";

export const TEST_ORIGIN = "https://thomas.test";
export const TEST_SECRET = "test-secret-not-used-anywhere-else";

export interface RequestOptions {
  /** A cookie value returned by addPerson: sends the request as that person. */
  as?: string;
  /** Sends a POST with these form fields and an Origin header equal to TEST_ORIGIN. */
  form?: Record<string, string>;
  method?: string;
  /** Extra headers. Set here, they win (for example a foreign Origin to test the refusal). */
  headers?: Record<string, string>;
}

export interface TestApp {
  /** A fresh in-memory SQLite database (sql.js) with every file of migrations/ applied in name order and foreign keys on. */
  db: Db;
  env: Env;
  /** The clock, in seconds. Tests move it: app.clock.now += 60. Starts at 1_800_000_000. */
  clock: { now: number };
  /** Answers the app's outbound requests. The default throws, so a test that reaches the network fails loudly. */
  outbound: { handler: (url: string, init?: RequestInit) => Response | Promise<Response> };
  /** Sends one request through handle(). path starts with "/". Redirects are returned, not followed. */
  request(path: string, opts?: RequestOptions): Promise<Response>;
  /** Inserts a person and returns the cookie value that signs in as them. */
  addPerson(input?: { name?: string; root?: boolean; publicUrl?: string | null }): Promise<{ person: Person; cookie: string }>;
  /** Inserts an event open from clock.now for three hours (or the given times), hosted by hostId, and checks the host in. */
  addEvent(hostId: string, input?: { title?: string; city?: string; opensAt?: number; closesAt?: number }): Promise<EventRow>;
  /** Inserts an active check-in at clock.now. */
  addCheckin(eventId: string, personId: string): Promise<void>;
  /** Inserts a stamp between two people at clock.now: completed with its expiry by default, or pending with completed: false. */
  addStamp(eventId: string, aId: string, bId: string, input?: { completed?: boolean }): Promise<Stamp>;
}

/** A new app with an empty database. Call it in each test: tests share nothing. */
export function makeApp(): Promise<TestApp> {
  throw new Error("not built yet: foundation slice");
}

/** The value of the session cookie a response sets, or null. */
export function cookieFrom(_res: Response): string | null {
  throw new Error("not built yet: foundation slice");
}
