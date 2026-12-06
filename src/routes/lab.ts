// CONTRACT STUB. Slice: lab.
// The lab: the detector at work on a made-up room, as a picture.
// It is the graph of make eval (planted fake groups among honest attendees), drawn once and stored, so the page costs no computing.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /lab    public
 * A short explanation in plain words, the numbers of the evaluation, and the picture:
 * honest attendees, hosts, and the fake groups, with the flagged accounts marked. It says clearly that the room is made up.
 */
export const labPage: Handler = notBuilt;
