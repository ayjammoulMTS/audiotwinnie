// Postgres pool and schema. The schema is idempotent and applied at boot.
const { Pool } = require("pg");

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const needsSsl = /sslmode=require|neon\.tech/.test(url);
const pool = new Pool({
  connectionString: url,
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  max: Number(process.env.PG_POOL_MAX || 10),
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  adult_confirmed_at TIMESTAMPTZ,
  banned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS profiles (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  handle TEXT NOT NULL,
  self_loc TEXT NOT NULL, self_age INT NOT NULL, self_sign TEXT NOT NULL, self_time TEXT NOT NULL,
  twin_loc TEXT NOT NULL, twin_age INT NOT NULL, twin_sign TEXT NOT NULL, twin_time TEXT NOT NULL,
  genre TEXT NOT NULL DEFAULT '',
  anthem TEXT NOT NULL DEFAULT '',
  artists TEXT[] NOT NULL DEFAULT '{}',
  artists_norm TEXT[] NOT NULL DEFAULT '{}',
  contact TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS profiles_self_age ON profiles(self_age);
CREATE INDEX IF NOT EXISTS profiles_twin_age ON profiles(twin_age);
CREATE INDEX IF NOT EXISTS profiles_self_sign_time ON profiles(self_sign, self_time);
CREATE INDEX IF NOT EXISTS profiles_twin_sign_time ON profiles(twin_sign, twin_time);
CREATE INDEX IF NOT EXISTS profiles_artists ON profiles USING GIN(artists_norm);

CREATE TABLE IF NOT EXISTS threads (
  id BIGSERIAL PRIMARY KEY,
  user_a BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_by BIGINT NOT NULL,
  reveal_a BOOLEAN NOT NULL DEFAULT FALSE,
  reveal_b BOOLEAN NOT NULL DEFAULT FALSE,
  read_a BIGINT NOT NULL DEFAULT 0,
  read_b BIGINT NOT NULL DEFAULT 0,
  last_msg_id BIGINT NOT NULL DEFAULT 0,
  last_from BIGINT,
  preview TEXT NOT NULL DEFAULT '',
  last_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (user_a < user_b),
  UNIQUE (user_a, user_b)
);
CREATE INDEX IF NOT EXISTS threads_b ON threads(user_b);

CREATE TABLE IF NOT EXISTS messages (
  id BIGSERIAL PRIMARY KEY,
  thread_id BIGINT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  from_id BIGINT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('text','song')),
  body TEXT NOT NULL DEFAULT '',
  song_title TEXT NOT NULL DEFAULT '',
  song_artist TEXT NOT NULL DEFAULT '',
  song_url TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, id);

CREATE TABLE IF NOT EXISTS blocks (
  blocker BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker, blocked)
);
CREATE INDEX IF NOT EXISTS blocks_blocked ON blocks(blocked);

CREATE TABLE IF NOT EXISTS reports (
  id BIGSERIAL PRIMARY KEY,
  reporter BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reported BIGINT REFERENCES users(id) ON DELETE SET NULL,
  thread_id BIGINT,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind TEXT NOT NULL,
  visitor TEXT,
  user_id BIGINT,
  path TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS events_at ON events(at);
CREATE INDEX IF NOT EXISTS events_kind_at ON events(kind, at);
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS share_nudged_at TIMESTAMPTZ;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS self_joined TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS twin_joined TEXT;
CREATE TABLE IF NOT EXISTS room_messages (
  id BIGSERIAL PRIMARY KEY,
  room TEXT NOT NULL,
  from_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS room_messages_room_id ON room_messages(room, id DESC);
CREATE TABLE IF NOT EXISTS circles (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS circle_members (
  circle_id BIGINT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  revealed BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (circle_id, user_id)
);
CREATE INDEX IF NOT EXISTS circle_members_user ON circle_members(user_id) WHERE left_at IS NULL;
CREATE TABLE IF NOT EXISTS circle_messages (
  id BIGSERIAL PRIMARY KEY,
  circle_id BIGINT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  from_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL DEFAULT '',
  song_title TEXT, song_artist TEXT, song_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shelves (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('film','book')),
  items JSONB NOT NULL DEFAULT '[]',
  items_norm TEXT[] NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);
ALTER TABLE profiles ALTER COLUMN self_loc DROP NOT NULL, ALTER COLUMN self_age DROP NOT NULL,
  ALTER COLUMN self_sign DROP NOT NULL, ALTER COLUMN self_time DROP NOT NULL,
  ALTER COLUMN twin_loc DROP NOT NULL, ALTER COLUMN twin_age DROP NOT NULL,
  ALTER COLUMN twin_sign DROP NOT NULL, ALTER COLUMN twin_time DROP NOT NULL;
CREATE INDEX IF NOT EXISTS shelves_items ON shelves USING GIN(items_norm);
CREATE INDEX IF NOT EXISTS circle_messages_circle ON circle_messages(circle_id, id DESC);
`;

async function migrate() {
  await pool.query(SCHEMA);
}

module.exports = { pool, migrate, q: (text, params) => pool.query(text, params) };
