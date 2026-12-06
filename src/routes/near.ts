// Slice: near (the distance between two phones).
// The iPhone app of each of the two people of a stamp posts its discovery token, reads the other phone's token,
// measures the distance by radio and posts it. The rules are in src/domain/near.ts. A stamp never depends on this.
// Every answer is for the stamp's two people only: anyone else, and a request with no session, gets 404, as the
// stamp page does. POSTs pass the same-origin check of src/index.ts like every other form.
import { NEAR_WINDOW_SECONDS } from "../config";
import { inNearWindow, NEAR_CM_LIMIT, isNearToken, readCm, readNear, saveCm, saveToken } from "../domain/near";
import { getStampOf } from "../domain/stamps";
import { errorPage, readForm } from "../lib/http";
import type { Ctx, Handler, Stamp } from "../types";

const NO_STAMP = "This stamp does not exist.";
const TOO_LATE = `The phones can only measure in the first ${Math.round(NEAR_WINDOW_SECONDS / 60)} minutes of a stamp.`;
const BAD_TOKEN = "This token is not valid.";
const BAD_CM = `The distance must be a whole number of centimetres from 0 to ${NEAR_CM_LIMIT}.`;

/** The stamp, when the person asking is one of its two people. */
async function myStamp(ctx: Ctx, stampId: string): Promise<Stamp | null> {
  if (ctx.me === null) return null;
  return getStampOf(ctx.db, stampId, ctx.me.id);
}

function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/**
 * POST /stamps/:stamp/near/token    field: token (base64, 1 to 4096 characters)
 * Stores my phone's discovery token. A second post replaces it. 204.
 */
export const postToken: Handler = async (req, ctx, params) => {
  // The body is read first and always, as the other forms of the app do.
  const form = await readForm(req);
  const stamp = await myStamp(ctx, params.stamp ?? "");
  if (stamp === null || ctx.me === null) return errorPage(404, NO_STAMP);
  const now = ctx.now();
  if (!inNearWindow(stamp, now)) return errorPage(400, TOO_LATE);
  const token = form.token ?? "";
  if (!isNearToken(token)) return errorPage(400, BAD_TOKEN);
  // The stamp can be deleted after it was read ("This is not who I met"): then nothing is written, and it is a 404.
  if (!(await saveToken(ctx.db, stamp.id, ctx.me.id, token, now))) return errorPage(404, NO_STAMP);
  return noContent();
};

/**
 * POST /stamps/:stamp/near/distance    field: cm (whole number, 0 to 10000)
 * Stores the distance my phone measured. The smallest one I sent is kept. 204.
 */
export const postDistance: Handler = async (req, ctx, params) => {
  const form = await readForm(req);
  const stamp = await myStamp(ctx, params.stamp ?? "");
  if (stamp === null || ctx.me === null) return errorPage(404, NO_STAMP);
  const now = ctx.now();
  if (!inNearWindow(stamp, now)) return errorPage(400, TOO_LATE);
  const cm = readCm(form.cm ?? "");
  if (cm === null) return errorPage(400, BAD_CM);
  if (!(await saveCm(ctx.db, stamp.id, ctx.me.id, cm, now))) return errorPage(404, NO_STAMP);
  return noContent();
};

/**
 * GET /stamps/:stamp/near
 * JSON {"peer_token": string|null, "mine_cm": number|null, "peer_cm": number|null}. Changes nothing.
 */
export const getNear: Handler = async (_req, ctx, params) => {
  const stamp = await myStamp(ctx, params.stamp ?? "");
  if (stamp === null || ctx.me === null) return errorPage(404, NO_STAMP);
  const near = await readNear(ctx.db, stamp.id, ctx.me.id);
  const body = JSON.stringify({
    peer_token: near.peer?.token ?? null,
    mine_cm: near.mine?.cm ?? null,
    peer_cm: near.peer?.cm ?? null,
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
};
