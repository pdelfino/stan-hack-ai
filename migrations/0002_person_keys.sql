-- A second device for the same account. The first key of a person stays in people.key_hash;
-- every key added later (a phone linked from a laptop) is a row here. Only SHA-256 hashes are stored.
CREATE TABLE person_keys (
  key_hash   TEXT PRIMARY KEY,
  person_id  TEXT NOT NULL REFERENCES people(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX person_keys_person ON person_keys(person_id);
