// Slice: lab.
// The lab: the detector at work on a made-up room, as a picture.
// It is the graph of make eval (planted fake groups among honest attendees), drawn once by make lab and stored in
// src/ui/lab-picture.ts, so the page costs no computing.
import { respondHtml } from "../lib/http";
import type { Handler } from "../types";
import { h, raw } from "../ui/html";
import { LAB_MARKS, LAB_NUMBERS, LAB_SVG } from "../ui/lab-picture";
import { layout } from "../ui/layout";

/**
 * GET /lab    public
 * A short explanation in plain words, the numbers of the evaluation, and the picture:
 * honest attendees, hosts, and the fake groups, with the flagged accounts marked. It says clearly that the room is made up.
 * From 900 pixels wide the picture and the numbers sit side by side, so a projector shows both without scrolling.
 */
export const labPage: Handler = (_req, ctx) => {
  const n = LAB_NUMBERS;
  // The picture and its marks are drawn by scripts/lab-picture.ts from no typed input: safe to insert as they are.
  const mark = (name: keyof typeof LAB_MARKS) => raw(LAB_MARKS[name]);
  const body = h`<div class="stack loose">
<div class="stack tight"><h1>The detector at work</h1>
<p class="big">This room is made up.</p></div>
<p>Trust starts at the hosts. It flows along stamps, from one person to the people they met, for a few steps only. A group that mostly stamps itself gets little of it, so its accounts are flagged for review.</p>
<div class="two-col">
<figure class="stack tight">${raw(LAB_SVG)}
<figcaption class="stack tight small">
<p>Each knot at the rim is a planted group of fake accounts.</p>
<p>${mark("host")} Host: trust starts here</p>
<p>${mark("dot")} Account not flagged</p>
<p>${mark("ring")} Flagged for review</p>
<p>${mark("thread")} Stamp from a planted group into the room</p>
</figcaption></figure>
<section class="stack"><h2>The numbers of this room</h2>
<ul class="list">
<li>${n.accounts} accounts in the made-up room, with ${n.stamps} stamps between them.</li>
<li>${n.hosts} hosts, where trust starts, and ${n.attendees} honest attendees around them.</li>
<li>${n.planted} planted fake accounts, in ${n.groups} groups. Each group stamps itself and has one or two stamps into the room.</li>
<li>${n.flagged} accounts flagged for review. ${n.plantedFlagged} of them are planted fake accounts.</li>
<li>${n.plantedNotFlagged} planted fake accounts not flagged: the detector misses them.</li>
<li>${n.honestFlagged} honest accounts flagged for review.</li>
</ul>
</section>
</div>
<p>The limit: a fake group that gets many honest attendees to stamp it looks honest.</p>
<p><a href="/about">What a stamp says, and what it does not</a></p>
</div>`;
  return respondHtml(layout({ title: "The detector at work", body, wide: true, me: ctx.me, origin: ctx.origin }));
};
