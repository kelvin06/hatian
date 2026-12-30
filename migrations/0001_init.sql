-- Hatian v1 schema. Money is integer centavos; timestamps are ISO 8601 UTC text.
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL CHECK (password_iterations > 0),
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT NOT NULL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id),
  expires_at TEXT NOT NULL
);

CREATE TABLE invites (
  token_hash TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('invite', 'reset')),
  user_id INTEGER REFERENCES users (id),
  created_by INTEGER NOT NULL REFERENCES users (id),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  CHECK ((kind = 'invite') = (user_id IS NULL))
);

CREATE TABLE login_attempts (
  username TEXT NOT NULL PRIMARY KEY COLLATE NOCASE,
  failures INTEGER NOT NULL,
  locked_until TEXT
);

-- AUTOINCREMENT: a deleted ride or expense id is never reused, so a stale request cannot hit another row.
CREATE TABLE rides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ride_date TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users (id),
  payer_id INTEGER NOT NULL REFERENCES users (id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE ride_members (
  ride_id INTEGER NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id),
  position INTEGER NOT NULL,
  PRIMARY KEY (ride_id, user_id),
  UNIQUE (ride_id, position)
);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ride_id INTEGER NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('transient', 'food', 'liquor', 'transport', 'other')),
  description TEXT NOT NULL DEFAULT '',
  amount_centavos INTEGER NOT NULL
    CHECK (typeof(amount_centavos) = 'integer' AND amount_centavos BETWEEN 1 AND 100000000),
  created_by INTEGER NOT NULL REFERENCES users (id),
  client_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (ride_id, created_by, client_id)
);

CREATE TABLE expense_shares (
  expense_id INTEGER NOT NULL REFERENCES expenses (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id),
  share_centavos INTEGER NOT NULL
    CHECK (typeof(share_centavos) = 'integer' AND share_centavos >= 0),
  PRIMARY KEY (expense_id, user_id)
);

CREATE INDEX idx_ride_members_user_id ON ride_members (user_id);
CREATE INDEX idx_expenses_ride_id ON expenses (ride_id);
CREATE INDEX idx_expense_shares_user_id ON expense_shares (user_id);
CREATE INDEX idx_sessions_user_id ON sessions (user_id);
