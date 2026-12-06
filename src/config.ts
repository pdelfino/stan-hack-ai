// The numbers of the protocol. They are rules, not settings to relax for a demo.

/** The code on a screen changes this often. */
export const CODE_STEP_SECONDS = 15;

/** A scanned code older than this is refused. */
export const CODE_MAX_AGE_SECONDS = 30;

/** A code issued this far in the future is refused (clock skew allowance). */
export const CODE_FUTURE_SKEW_SECONDS = 5;

/** After a good scan, the time a person has to send the form that follows. */
export const TICKET_MAX_AGE_SECONDS = 300;

/** Both people must confirm a stamp within this time, or it is void. */
export const PENDING_STAMP_SECONDS = 600;

/** A stamp fades: ten years after it is completed it no longer counts, like a Canadian passport. */
export const STAMP_TTL_SECONDS = 10 * 365 * 24 * 3600;

/** Stamps are scarce: started per person in any hour, and in any day. */
export const STAMPS_PER_HOUR = 12;
export const STAMPS_PER_DAY = 40;

/** The rule of two: "met in person" needs this many different people, the host at the door included. */
export const CONFIRMATIONS_FOR_MET = 2;

export const EVENT_DEFAULT_HOURS = 3;
export const EVENT_MAX_HOURS = 12;

export const NAME_MAX = 60;
export const TITLE_MAX = 80;
export const NOTE_MAX = 280;
export const LINK_MAX = 200;

/**
 * A person's link may only point to these sites (or a subdomain of one), over https.
 * A page that says "met in person" must not lend its trust to an unknown site.
 */
export const ALLOWED_LINK_HOSTS = [
  "stan.store",
  "instagram.com",
  "tiktok.com",
  "youtube.com",
  "linkedin.com",
  "github.com",
  "x.com",
  "substack.com",
  "linktr.ee",
];

/** The code two people read aloud: four characters, none that sound or look alike. */
export const MATCH_CODE_LENGTH = 4;
export const MATCH_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** The model that writes the note to forward, through OpenRouter. */
export const DEFAULT_NOTE_MODEL = "anthropic/claude-sonnet-5.5";
/**
 * How much that model may think before it writes. This model always thinks, and "low" is the least it accepts.
 * Thinking counts against the limit of the answer, so an answer can be cut before its first sentence ends.
 */
export const DEFAULT_NOTE_EFFORT = "low";
export const NOTE_TIMEOUT_MS = 6000;

/** The two phones of a stamp may swap tokens and send a distance only this long after the stamp was started. */
export const NEAR_WINDOW_SECONDS = 300;

/** A distance is shown next to a stamp only when both phones measured at most this many centimetres. */
export const NEAR_MAX_CM = 300;

export const COOKIE_NAME = "thomas_key";
export const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 3600;
