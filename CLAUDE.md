# Thomas · rules of this repository

Thomas records that two people met in person, inside a hosted event. The badge a person gets is M.E.T. (Met, at an Event, by Two). Built at HackAI Toronto, 2026-DECEMBER-05 and 06. The plan and its log are in issue #1.

## Commands

- `make ci` lints, typechecks and runs the tests. It is the gate: nothing lands that fails it.
- `make eval` runs the detector against planted fake groups and fails under the bar in `eval/README.org`.
- `make smoke` walks one whole stamp through a running app (`BASE_URL=...`).
- `make dev` runs the app on the laptop with a local database.

## Where things are

| Path | What |
|---|---|
| `migrations/` | The data shape. One file per change, applied in name order. |
| `src/routes.ts` | Every URL of the app. A new page starts here. |
| `src/types.ts`, `src/config.ts`, `src/brand.ts` | Shared types, the numbers of the protocol, the names. |
| `src/lib/` | Database adapter, session, signed codes, HTTP helpers, validation. |
| `src/ui/` | The `h` template (escapes everything), the layout, the QR code, the one stylesheet and the one script. |
| `src/domain/` | Rules about the data: what counts, who confirmed whom, the note to forward. |
| `src/detector/` | The ranking that finds groups of fake accounts. Pure functions. |
| `src/routes/` | One file per group of pages. |
| `test/` | Tests run in Node against an in-memory SQLite, through the real entry point. |
| `eval/` | The detector's evaluation. |
| `ios/` | The iPhone app, an extra: the same pages, a scanner, and the distance between the two phones of a stamp. Its rules and checks are in `ios/README.org`. |
| `docs/hackathon/` | The brief and the rules of the hackathon. A record: do not edit. |

## Rules

Words
- The only claim is "met in person". Never "verified", "certified", "human", "real person", "trusted". Use `CLAIM`, `BADGE_NAME` and `APP_NAME` from `src/brand.ts`; do not type them out.
- Never show a bare count of people. A number appears only next to where the trust comes from (the viewer, or a host).
- A stranger never sees the list of who met whom.
- About the Linux Foundation's credentials: "shaped like". Never "compatible" or "compliant".
- Plain words, short sentences. No em-dashes anywhere. Dates for people carry the month name.

Safety
- No key, token or password in the repository, in a test, in a log line or in an error message.
- Text typed by a person reaches a page only through the `h` template in `src/ui/html.ts`.
- GET never changes state (the two visit counters are the exception). POST is refused unless it comes from our own pages.
- A person's link is stored only after `cleanLink`: https and an allowed host.
- No audio, no photos, no contact lists, no location. Everything the app stores about a person is listed on the page `/about` ("What we keep", in `src/routes/home.ts`), with a test. A change that stores something new adds it to that page in the same change. The camera of the iPhone app reads a code and keeps no picture.
- Nothing in this app holds or moves money.

Code
- TypeScript, strict. No new dependency without asking. No code copied from another repository.
- Pages are rendered on the server. Slices write no CSS and no client JavaScript: they compose the helpers in `src/ui/layout.ts`.
- The numbers in `src/config.ts` are the protocol. Do not change one to make a test or a demo pass.
- Every rule has a test that fails when the rule is broken. Tests use `makeApp()` from `test/helpers/app.ts` and never the network.
- Times are integers: seconds since 1970. The clock is `ctx.now()`, never `Date.now()`.
