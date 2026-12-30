-- One counter per client address for login, setup and admin recovery. key_hash is a SHA-256, so no
-- address is stored.
CREATE TABLE ip_limits (
  key_hash TEXT NOT NULL PRIMARY KEY,
  hits INTEGER NOT NULL,
  window_ends_at TEXT NOT NULL
);
-- When a failed-login count last changed, so old counts can be removed. Rows from before this
-- migration keep NULL and count as old.
ALTER TABLE login_attempts ADD COLUMN updated_at TEXT;
