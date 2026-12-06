// CONTRACT STUB. Slice: note.
// The note a supporter forwards to a friend. A model drafts it; code decides what stays.
// The model is never trusted with a claim: a sentence survives only if it is anchored in what the supporter typed.
import type { Deps } from "../types";

export interface NoteFacts {
  authorName: string;
  subjectName: string;
  eventTitle: string;
  city: string;
  /** For people: "6 December 2026". */
  date: string;
  /** The sentence the supporter typed, already clean (cleanNote). */
  noteRaw: string;
  /** The link the friend opens: <origin>/r/<slug>. */
  link: string;
}

export interface NoteResult {
  text: string;
  source: "model" | "template";
}

/**
 * The note with no model, first person, plain:
 * "I met <subject> in person at <event> in <city> on <date>. <noteRaw> <link>"
 * (a full stop is added after noteRaw when it has no end punctuation).
 */
export function templateNote(_facts: NoteFacts): string {
  throw new Error("not built yet: note slice");
}

/**
 * Decides what stays from a draft. Returns the kept sentences joined by one space ("" when none stay).
 *   - A sentence stays only if it shares at least one content word with noteRaw. A content word has 4 letters
 *     or more and is not in the stop list; the comparison ignores case and punctuation.
 *     Exception: a sentence that only restates the facts (it names the subject and the event, the city or the date)
 *     stays too.
 *   - A sentence that makes a claim the product never makes is dropped, whatever else it says:
 *     verified, certified, guarantee, trusted, trustworthy, authentic, legit, official, human, real person.
 *   - At most 3 sentences and 400 characters in total; what goes beyond is dropped from the end.
 *   - Links in the draft are removed: the only link is the one the code appends.
 */
export function filterNote(_draft: string, _facts: NoteFacts): string {
  throw new Error("not built yet: note slice");
}

/**
 * Writes the note. With a key: one request to OpenRouter (POST https://openrouter.ai/api/v1/chat/completions,
 * model from deps.model or DEFAULT_NOTE_MODEL, a limit of NOTE_TIMEOUT_MS), then filterNote, then the link
 * appended on its own at the end. source is "model".
 * The template is used instead (source "template") when: there is no key, the answer is not a 200, the request
 * times out or throws, the answer has no text, or nothing survives the filter.
 * Never throws. The key is sent only in the Authorization header and never logged.
 */
export function writeNote(
  _deps: { fetch: Deps["fetch"]; apiKey: string | undefined; model: string | undefined },
  _facts: NoteFacts,
): Promise<NoteResult> {
  throw new Error("not built yet: note slice");
}
