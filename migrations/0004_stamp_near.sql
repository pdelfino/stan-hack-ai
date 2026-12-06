-- The distance between the two phones of a stamp, measured by radio (the iPhone app, Nearby Interaction).
-- One row per stamp and person: the discovery token that person's phone sent (base64, replaced by a second post),
-- and the smallest distance in centimetres that person's phone reported. Both are optional and short-lived evidence:
-- a stamp never depends on them. A pending stamp that is deleted ("this is not who I met") takes its rows with it.
CREATE TABLE stamp_near (
  stamp_id   TEXT NOT NULL REFERENCES stamps(id) ON DELETE CASCADE,
  person_id  TEXT NOT NULL REFERENCES people(id),
  token      TEXT,
  cm         INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (stamp_id, person_id)
);
