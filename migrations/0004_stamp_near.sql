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

-- A void pending stamp that the pair starts again keeps its row in stamps but gets a new id (INSERT_STAMP in
-- src/domain/stamps.ts). What the phones sent for the old stamp is not about the new one: it is deleted first,
-- so the change of id is not refused by the foreign key, and the new stamp starts with nothing measured.
CREATE TRIGGER stamp_near_forget_old_id
BEFORE UPDATE OF id ON stamps
WHEN NEW.id IS NOT OLD.id
BEGIN
  DELETE FROM stamp_near WHERE stamp_id = OLD.id;
END;
