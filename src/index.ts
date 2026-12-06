// Entry point. One request in, one response out.
// handle() takes everything it needs as arguments, so tests run it with a test database and a fixed clock.

import { d1Db } from "./lib/db";
import { errorPage, isSameOrigin, withSecurityHeaders } from "./lib/http";
import { personFromRequest } from "./lib/session";
import { matchRoute } from "./routes";
import type { Ctx, Deps, Env } from "./types";

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  const origin = (deps.env.APP_ORIGIN ?? url.origin).replace(/\/+$/, "");
  let res: Response;
  try {
    const match = matchRoute(req.method, url.pathname);
    if (!match) {
      res = errorPage(404, "This page does not exist.");
    } else if (req.method !== "GET" && req.method !== "HEAD" && !isSameOrigin(req, origin)) {
      res = errorPage(403, "This form was sent from another site.");
    } else {
      const me = await personFromRequest(req, deps.db);
      const ctx: Ctx = { ...deps, origin, url, me };
      res = await match.handler(req, ctx, match.params);
    }
  } catch (err) {
    console.error(err);
    res = errorPage(500, "Something broke on our side. Try again.");
  }
  return withSecurityHeaders(res);
}

export default {
  fetch(req: Request, env: Env, execution: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
    return handle(req, {
      env,
      db: d1Db(env.DB),
      now: () => Math.floor(Date.now() / 1000),
      fetch: (input, init) => fetch(input, init),
      waitUntil: (work) => execution.waitUntil(work),
      log: (line) => console.log(line),
    });
  },
};
