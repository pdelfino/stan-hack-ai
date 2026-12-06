// Slice: lab.
// The lab: the detector at work on a made-up room, as a picture.
// It is the graph of make eval (planted fake groups among honest attendees), drawn once by make lab and stored in
// src/ui/lab-picture.ts, so the page costs no computing.
import { respondHtml } from "../lib/http";
import type { Handler } from "../types";
import { h, raw } from "../ui/html";
import { LAB_NUMBERS, LAB_SVG } from "../ui/lab-picture";
import { layout } from "../ui/layout";

/**
 * GET /lab    public
 * A short explanation in plain words, the numbers of the evaluation, and the picture:
 * honest attendees, hosts, and the fake groups, with the flagged accounts marked. It says clearly that the room is made up.
 */
export const labPage: Handler = (_req, ctx) => {
  const n = LAB_NUMBERS;
  // The picture is drawn by scripts/lab-picture.ts from no typed input: it is safe to insert as it is.
  const picture = raw(LAB_SVG);
  const body = h`<div class="stack loose">
<div class="stack tight"><h1>The detector at work</h1>
<p class="big">This room is made up.</p></div>
<div class="stack">
<p>Trust starts at the hosts.</p>
<p>It flows along stamps, from one person to the people they met, for a few steps only.</p>
<p>A group that mostly stamps itself gets little of it, so its accounts are flagged for review.</p>
</div>
<figure class="stack tight">${picture}
<figcaption class="muted small">Each event is a crowd around its host. The knots at the rim are planted groups, tied to the room by one or two stamps.</figcaption></figure>
<section class="stack"><h2>The numbers of this room</h2>
<ul class="list">
<li>${n.accounts} accounts in the made-up room, with ${n.stamps} stamps between them.</li>
<li>${n.hosts} hosts, where trust starts, and ${n.attendees} honest attendees around them.</li>
<li>${n.planted} planted fake accounts, in ${n.groups} groups. Each group stamps itself and has one or two stamps into the room.</li>
<li>${n.flagged} accounts flagged for review. ${n.plantedFlagged} of them are planted fake accounts.</li>
<li>${n.honestFlagged} honest accounts flagged for review.</li>
</ul>
</section>
<p>The limit: a fake group that gets many honest attendees to stamp it looks honest.</p>
<p><a href="/about">What a stamp says, and what it does not</a></p>
</div>`;
  return respondHtml(layout({ title: "The detector at work", body, wide: true, me: ctx.me }));
};
