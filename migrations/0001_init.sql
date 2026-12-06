-- Thomas: data shape.
-- Every time is an integer: seconds since 1970 (UTC).
-- D1 enforces foreign keys. The test database turns them on too.

-- One row per account. An account is one browser: the cookie holds a secret,
-- and only the SHA-256 of that secret is stored here.
CREATE TABLE people (
  id              TEXT PRIMARY KEY,
  key_hash        TEXT NOT NULL UNIQUE,
  slug            TEXT NOT NULL UNIQUE,          -- public page: /p/<slug>
  name            TEXT NOT NULL,
  public_url      TEXT,                          -- the person's own page elsewhere (allowed hosts only)
  link_checked_at INTEGER,                       -- when a link back to /p/<slug> was last found on public_url
  met_link        TEXT,                          -- "for people I met" (allowed hosts only)
  is_root         INTEGER NOT NULL DEFAULT 0,    -- a host or creator checked some other way; trust starts here
  removed_at      INTEGER,                       -- removed by the operator after a review
  created_at      INTEGER NOT NULL
);

-- A host opens an event. Check-ins and stamps happen only between opens_at and closes_at.
CREATE TABLE events (
  id         TEXT PRIMARY KEY,
  host_id    TEXT NOT NULL REFERENCES people(id),
  title      TEXT NOT NULL,
  city       TEXT NOT NULL,
  opens_at   INTEGER NOT NULL,
  closes_at  INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX events_host ON events(host_id);

-- The door: this account scanned the code on the host's screen while the event was open.
CREATE TABLE checkins (
  event_id   TEXT NOT NULL REFERENCES events(id),
  person_id  TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL,
  removed_at INTEGER,                            -- the host removed this person at the door
  PRIMARY KEY (event_id, person_id)
);
CREATE INDEX checkins_person ON checkins(person_id);

-- The stamp: two people at the same event. a showed a code, b scanned it, both confirmed.
-- One row per pair per event (pair_key). A row with completed_at NULL is pending.
CREATE TABLE stamps (
  id           TEXT PRIMARY KEY,
  event_id     TEXT NOT NULL REFERENCES events(id),
  a_id         TEXT NOT NULL REFERENCES people(id),
  b_id         TEXT NOT NULL REFERENCES people(id),
  pair_key     TEXT NOT NULL UNIQUE,             -- "<event_id>:<smaller person id>:<larger person id>"
  created_at   INTEGER NOT NULL,
  a_ok_at      INTEGER,
  b_ok_at      INTEGER,
  completed_at INTEGER,                          -- set when both have confirmed
  expires_at   INTEGER,                          -- completed_at + STAMP_TTL_SECONDS: a stamp fades
  CHECK (a_id <> b_id)
);
CREATE INDEX stamps_a ON stamps(a_id);
CREATE INDEX stamps_b ON stamps(b_id);
CREATE INDEX stamps_event ON stamps(event_id);

-- The supporter's link: after a stamp, author writes one sentence and gets a link to send to friends.
-- The page behind the link shows who vouches and how, then the subject's own page.
CREATE TABLE referrals (
  id           TEXT PRIMARY KEY,
  stamp_id     TEXT NOT NULL REFERENCES stamps(id),
  author_id    TEXT NOT NULL REFERENCES people(id),   -- the supporter who writes
  subject_id   TEXT NOT NULL REFERENCES people(id),   -- the other person of the stamp
  slug         TEXT NOT NULL UNIQUE,                  -- public page: /r/<slug>
  note_raw     TEXT NOT NULL,                         -- the sentence the supporter typed
  forward_note TEXT NOT NULL,                         -- the note to forward, after the filter
  note_source  TEXT NOT NULL CHECK (note_source IN ('model', 'template')),
  created_at   INTEGER NOT NULL,
  UNIQUE (stamp_id, author_id)
);
CREATE INDEX referrals_author ON referrals(author_id);
CREATE INDEX referrals_subject ON referrals(subject_id);

CREATE TABLE visits (
  id          TEXT PRIMARY KEY,
  referral_id TEXT NOT NULL REFERENCES referrals(id),
  kind        TEXT NOT NULL CHECK (kind IN ('open', 'click_offer')),
  created_at  INTEGER NOT NULL
);
CREATE INDEX visits_referral ON visits(referral_id);

-- Detector output: the accounts flagged by the last run. Each run replaces every row.
CREATE TABLE flags (
  person_id TEXT PRIMARY KEY REFERENCES people(id),
  score     REAL NOT NULL,
  reason    TEXT NOT NULL,
  run_at    INTEGER NOT NULL
);
