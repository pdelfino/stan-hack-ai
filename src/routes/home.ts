import { APP_NAME, BADGE_MEANING, BADGE_NAME, CLAIM, TAGLINE } from "../brand";
import { CODE_MAX_AGE_SECONDS, CODE_STEP_SECONDS, CONFIRMATIONS_FOR_MET, MATCH_CODE_LENGTH } from "../config";
import { respondHtml } from "../lib/http";
import type { Handler } from "../types";
import { h } from "../ui/html";
import { badge, layout, linkButton } from "../ui/layout";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** A small number of the protocol as a word: 2 is "two". The pages never spell a number of src/config.ts by hand. */
function word(count: number): string {
  return WORDS[count] ?? String(count);
}

/**
 * GET /
 * What the app is, in three short lines, with the tagline.
 * Two buttons: "Host an event" (/host) and "My page" (/me).
 */
export const home: Handler = (_req, ctx) => {
  const body = h`<div class="stack loose">
<div class="stack tight"><h1>${APP_NAME}</h1><p class="tagline">${TAGLINE}</p></div>
<div class="stack">
<p>Followers can be bought. Faces can be generated. A meeting in a room cannot.</p>
<p>${APP_NAME} records one thing: that two people ${CLAIM}, at an event with a host.</p>
<p>When ${word(CONFIRMATIONS_FOR_MET)} different people have confirmed you, you are ${BADGE_NAME}: ${BADGE_MEANING}.</p>
${badge("met")}
</div>
<div class="stack tight">${linkButton("/host", "Host an event")}${linkButton("/me", "My page", "quiet")}</div>
<section class="stack"><h2>How it works</h2>
<ol>
<li>A host opens an event. A code on the host's screen changes every ${CODE_STEP_SECONDS} seconds.</li>
<li>You scan it with your camera. You are at the door.</li>
<li>You meet someone. One shows a code, the other scans it. You both read ${word(MATCH_CODE_LENGTH)} characters aloud and confirm.</li>
<li>You each get a link to send to your friends: who you met, where and when.</li>
</ol>
</section>
</div>`;
  return respondHtml(layout({ title: TAGLINE, body, me: ctx.me, origin: ctx.origin }));
};

/**
 * GET /about
 * What a stamp claims and what it does not. The honest limits, in plain words.
 */
export const about: Handler = (_req, ctx) => {
  const body = h`<div class="stack loose">
<h1>What a stamp says, and what it does not</h1>
<section class="stack"><h2>What a stamp says</h2>
<p>Two accounts were at the same hosted event. One scanned the other's code within ${CODE_MAX_AGE_SECONDS} seconds. Both saw the same ${word(MATCH_CODE_LENGTH)} characters and both confirmed.</p>
</section>
<section class="stack"><h2>What it does not say</h2>
<p>It does not say a person is honest or who they claim to be. It says they were met.</p>
<p>It does not prove one account per person. The host at the door is the check: one body, one account.</p>
<p>Someone inside the event can still pass a code to a person outside. The code read aloud and the host make that harder, not impossible.</p>
<p>An account lives in the browsers it was linked on. Clear them all and the account is gone. There is no recovery yet.</p>
<p>A distance next to a stamp is what the two phones reported. A changed app could report a false one. A stamp never depends on it.</p>
</section>
<section class="stack"><h2>What we keep</h2>
<p>A name, up to two links you give us, who came in at which event's door, and who confirmed whom there, with the times. For a host, the events they open: a title and a city.</p>
<p>The sentence you write about a meeting, if you write one, and the note made from it. To draft that note, the sentence goes to a model at another company, with the two names, the event, the city and the date.</p>
<p>Each time a friend link is opened or its button is pressed, with the time. Not by whom.</p>
<p>A flag on an account, when a host puts it under review after the detector marked it.</p>
<p>From the iPhone app: the random token a phone sends so the other phone can find it by radio, and how far apart the two phones measured each other.</p>
<p>No photo, no audio, no location, no contact list. The key in your browser is kept only as a hash.</p>
<p>Our host, Cloudflare, keeps logs of requests for a short time, as any web host does.</p>
</section>
<section class="stack"><h2>Why the name</h2>
<p>${APP_NAME} would not believe until he saw for himself. Online, that is a good habit again.</p>
</section>
${linkButton("/", "Back to the start", "quiet")}
</div>`;
  return respondHtml(layout({ title: "What a stamp says", body, me: ctx.me, origin: ctx.origin }));
};
