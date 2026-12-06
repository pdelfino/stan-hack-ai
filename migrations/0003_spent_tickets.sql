-- A ticket is good for one use. The random nonce a ticket carries is written here in the same batch
-- as what the ticket allowed (a check-in, a new account), so the same ticket posted a second time fails
-- on the primary key and writes nothing. A row is useless once its ticket is too old to pass anyway
-- (TICKET_MAX_AGE_SECONDS), so old rows may be deleted at any time.
CREATE TABLE spent_tickets (
  nonce    TEXT PRIMARY KEY,
  spent_at INTEGER NOT NULL
);
CREATE INDEX spent_tickets_spent_at ON spent_tickets(spent_at);
