// The real database allows a limited number of queries per request, and the two fragments of this slice are
// asked for every 3 seconds by every open page. So no page of the slice may run one query per stamp or per person:
// each request below sends the same number of queries with 1 pending stamp and with 11, and never more than 12.
import { describe, expect, it } from "vitest";
import { BADGE_NAME } from "../../src/brand";
import type { EventRow, Stamp } from "../../src/types";
import type { TestApp } from "../helpers/app";
import {
  codeOn,
  codePath,
  confirm,
  countQueries,
  type Guest,
  guestAt,
  justBefore,
  reject,
  removeCheckin,
  room,
  scanPath,
  startedFrom,
  WRITES_A_STAMP,
} from "./helpers";

const BUDGET = 12;

interface Crowd {
  app: TestApp;
  event: EventRow;
  /** She showed her code. */
  ana: Guest;
  /** The address behind her code, still fresh. */
  path: string;
  /** The people who scanned it, in order, and the pending stamp each one started with her. */
  scanners: Guest[];
  stamps: Stamp[];
  /** Checked in, with no stamp yet. */
  dora: Guest;
}

/** Ana showed her code and n people scanned it: n pending stamps, all on her code page. */
async function crowd(n: number): Promise<Crowd> {
  const { app, ana, event } = await room();
  const path = await codePath(app, ana, event.id);
  const scanners: Guest[] = [];
  const stamps: Stamp[] = [];
  for (let i = 0; i < n; i++) {
    const guest = await guestAt(app, event.id, `Guest ${i}`);
    scanners.push(guest);
    stamps.push(await startedFrom(app, path, guest));
    // One second apart, so the first scan is the oldest stamp. The code is still fresh after eleven of them.
    app.clock.now += 1;
  }
  const dora = await guestAt(app, event.id, "Dora");
  return { app, event, ana, path, scanners, stamps, dora };
}

/** Sets a crowd up for one request and gives that request, not yet sent. */
type Case = (crowd: Crowd) => Promise<() => Promise<Response>>;

const first = (crowd: Crowd): { stamp: Stamp; scanner: Guest } => ({
  stamp: crowd.stamps[0] as Stamp,
  scanner: crowd.scanners[0] as Guest,
});

/** Ana confirmed every one of them: each stamp waits on the other person. */
async function anaConfirmsAll({ app, ana, stamps }: Crowd): Promise<void> {
  for (const stamp of stamps) expect((await confirm(app, ana, stamp.id)).status).toBe(303);
}

async function everyoneConfirms(crowd: Crowd): Promise<void> {
  await anaConfirmsAll(crowd);
  for (let i = 0; i < crowd.stamps.length; i++) {
    expect((await confirm(crowd.app, crowd.scanners[i] as Guest, (crowd.stamps[i] as Stamp).id)).status).toBe(303);
  }
}

/** One request, as a case: the page and what it must show, so a count is never the count of a refusal. */
function get(path: (crowd: Crowd) => string, as: (crowd: Crowd) => Guest, shows: (html: string, crowd: Crowd) => void, before?: (crowd: Crowd) => Promise<void>): Case {
  return async (crowd) => {
    await before?.(crowd);
    return async () => {
      const res = await crowd.app.request(path(crowd), { as: as(crowd).cookie });
      expect(res.status).toBe(200);
      shows(await res.clone().text(), crowd);
      return res;
    };
  };
}

const codeLive = ({ event }: Crowd): string => `/e/${event.id}/code/live`;
const codePage = ({ event }: Crowd): string => `/e/${event.id}/code`;
const stampLive = (crowd: Crowd): string => `/stamps/${first(crowd).stamp.id}/live`;
const stampPage = (crowd: Crowd): string => `/stamps/${first(crowd).stamp.id}`;
const asAna = ({ ana }: Crowd): Guest => ana;
const asScanner = (crowd: Crowd): Guest => first(crowd).scanner;

const asksToConfirm = (html: string, crowd: Crowd): void => {
  expect(html).toContain(`/stamps/${first(crowd).stamp.id}/confirm`);
};
const waits = (html: string): void => {
  expect(html).toContain("Waiting for Guest 0.");
};
const showsTheCode = (html: string): void => {
  expect(html).toContain('class="qr"');
};
const showsFourCharacters = (html: string): void => {
  expect(codeOn(html)).not.toBeNull();
};
const showsTheBadge = (html: string): void => {
  expect(html).toContain(BADGE_NAME);
};

async function hostRemovesTheScanners({ app, event, scanners }: Crowd): Promise<void> {
  for (const scanner of scanners) await removeCheckin(app, event.id, scanner.person.id);
}

const CASES: Record<string, Case> = {
  // The two polled fragments.
  "the code fragment, a stamp to confirm": get(codeLive, asAna, asksToConfirm),
  "the code fragment, every stamp waiting on the other person": get(codeLive, asAna, waits, anaConfirmsAll),
  "the code fragment, every scanner removed by the host": get(codeLive, asAna, showsTheCode, hostRemovesTheScanners),
  "the code fragment of a person who scanned": get(codeLive, asScanner, showsTheCode),
  "the stamp fragment, pending, for the one who showed the code": get(stampLive, asAna, showsFourCharacters),
  "the stamp fragment, pending, for the one who scanned": get(stampLive, asScanner, showsFourCharacters),
  "the stamp fragment, complete": get(stampLive, asAna, showsTheBadge, everyoneConfirms),
  // The pages.
  "the code page, a stamp to confirm": get(codePage, asAna, asksToConfirm),
  "the code page, every stamp waiting on the other person": get(codePage, asAna, waits, anaConfirmsAll),
  "the stamp page, pending": get(stampPage, asAna, showsFourCharacters),
  "the stamp page, complete": get(stampPage, asAna, showsTheBadge, everyoneConfirms),
  "the scan page": async (crowd) => async () => {
    const res = await crowd.app.request(crowd.path, { as: crowd.dora.cookie });
    expect(res.status).toBe(200);
    return res;
  },
  // The forms.
  "POST /s, a new stamp": async (crowd) => {
    const ticket = await scanPath(crowd.app, crowd.path, crowd.dora);
    return async () => {
      const res = await crowd.app.request("/s", { as: crowd.dora.cookie, form: { ticket } });
      expect(res.status).toBe(303);
      return res;
    };
  },
  "POST /s, a second scan that carries on with the pending stamp": async (crowd) => {
    const { app, dora, path } = crowd;
    const ticket = await scanPath(app, path, dora);
    expect((await app.request("/s", { as: dora.cookie, form: { ticket } })).status).toBe(303);
    app.clock.now += 1;
    const scannedAgain = await scanPath(app, path, dora);
    return async () => {
      const res = await app.request("/s", { as: dora.cookie, form: { ticket: scannedAgain } });
      expect(res.status).toBe(303);
      return res;
    };
  },
  "POST /s, a second tap: a ticket that was used, and its stamp still pending": async (crowd) => {
    const { app, dora, path } = crowd;
    const ticket = await scanPath(app, path, dora);
    const first = await app.request("/s", { as: dora.cookie, form: { ticket } });
    expect(first.status).toBe(303);
    return async () => {
      const res = await app.request("/s", { as: dora.cookie, form: { ticket } });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(first.headers.get("location"));
      return res;
    };
  },
  "POST /s, a ticket that was used, after a no": async (crowd) => {
    const { app, ana, dora, path } = crowd;
    const ticket = await scanPath(app, path, dora);
    const first = await app.request("/s", { as: dora.cookie, form: { ticket } });
    const stampId = first.headers.get("location")?.slice("/stamps/".length) ?? "";
    expect((await reject(app, ana, stampId)).status).toBe(303);
    return async () => {
      const res = await app.request("/s", { as: dora.cookie, form: { ticket } });
      expect(res.status).toBe(400);
      return res;
    };
  },
  // The longest way through POST /s: the check passes, the write refuses, and the check runs again to name the rule.
  "POST /s, the event closes between the check and the write": async (crowd) => {
    const { app, dora, event, path } = crowd;
    const ticket = await scanPath(app, path, dora);
    // The host's own write goes straight to the database: it is not a query of the request that is counted.
    const run = app.db.run.bind(app.db);
    justBefore(app, WRITES_A_STAMP, () => run("UPDATE events SET closes_at = ? WHERE id = ?", app.clock.now, event.id));
    return async () => {
      const res = await app.request("/s", { as: dora.cookie, form: { ticket } });
      expect(res.status).toBe(409);
      return res;
    };
  },
  "the first confirmation": async (crowd) => async () => {
    const res = await confirm(crowd.app, crowd.ana, first(crowd).stamp.id);
    expect(res.status).toBe(303);
    return res;
  },
  "the second confirmation": async (crowd) => {
    await anaConfirmsAll(crowd);
    return async () => {
      const res = await confirm(crowd.app, first(crowd).scanner, first(crowd).stamp.id);
      expect(res.status).toBe(303);
      return res;
    };
  },
  "a confirmation that is refused": async (crowd) => {
    await removeCheckin(crowd.app, crowd.event.id, first(crowd).scanner.person.id);
    return async () => {
      const res = await confirm(crowd.app, crowd.ana, first(crowd).stamp.id);
      expect(res.status).toBe(403);
      return res;
    };
  },
  "a no": async (crowd) => async () => {
    const res = await reject(crowd.app, crowd.ana, first(crowd).stamp.id);
    expect(res.status).toBe(303);
    return res;
  },
};

/** The queries of the one request of a case. The crowd and the set-up are not counted. */
async function queriesWith(pending: number, setUp: Case): Promise<number> {
  const people = await crowd(pending);
  const send = await setUp(people);
  return (await countQueries(people.app, send)).queries;
}

describe("the number of queries of a request does not grow with the stamps a person has", () => {
  for (const [name, setUp] of Object.entries(CASES)) {
    it(`${name}: the same with 1 pending stamp and with 11, and at most ${BUDGET}`, async () => {
      const few = await queriesWith(1, setUp);
      const many = await queriesWith(11, setUp);
      expect(many).toBe(few);
      expect(many).toBeLessThanOrEqual(BUDGET);
      expect(few).toBeGreaterThan(0);
    });
  }
});
