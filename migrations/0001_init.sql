-- Learner state & history. Curriculum is bundled (content/n5/curriculum.json), not stored here.

CREATE TABLE item_states (
  item_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  mastery REAL NOT NULL DEFAULT 0,
  due_at INTEGER NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_outcome TEXT,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  skills_seen TEXT NOT NULL DEFAULT '[]',
  fsrs TEXT NOT NULL
);
CREATE INDEX item_states_due ON item_states(due_at);

CREATE TABLE learner_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  daily_minutes INTEGER NOT NULL DEFAULT 12,
  furigana_mode TEXT NOT NULL DEFAULT 'unlearned',
  voice_mode INTEGER NOT NULL DEFAULT 0,
  tts_rate REAL NOT NULL DEFAULT 0.8,
  priority_unit TEXT
);
INSERT INTO learner_profile (id) VALUES (1);

CREATE TABLE learner_notes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,            -- misconception | preference | strength | fact
  content TEXT NOT NULL,
  item_ids TEXT NOT NULL DEFAULT '[]',
  source TEXT,
  created_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE kb_edges_learned (
  id TEXT PRIMARY KEY,
  from_id TEXT NOT NULL,
  rel TEXT NOT NULL,              -- learner_confuses
  to_id TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (from_id, rel, to_id)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  origin TEXT NOT NULL,           -- daily | cards_review
  plan TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  summary TEXT
);
CREATE INDEX sessions_date ON sessions(date);

CREATE TABLE messages (
  session_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,             -- UIMessage[] JSON
  updated_at INTEGER NOT NULL
);

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,            -- tool call id
  session_id TEXT NOT NULL,
  kind TEXT NOT NULL,             -- quiz | speak | write
  format TEXT NOT NULL,
  skill TEXT NOT NULL,
  purpose TEXT NOT NULL,
  item_ids TEXT NOT NULL,
  payload TEXT NOT NULL,          -- tool input
  response TEXT NOT NULL,
  correct INTEGER NOT NULL,
  confidence TEXT NOT NULL,
  outcome TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX attempts_session ON attempts(session_id);
CREATE INDEX attempts_created ON attempts(created_at);

CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,             -- question | concept | qa
  session_id TEXT NOT NULL,
  title TEXT NOT NULL,
  skill TEXT,
  item_ids TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  last_outcome TEXT,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  flagged INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX cards_created ON cards(created_at);

CREATE TABLE usage (
  date TEXT PRIMARY KEY,
  turns INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE login_attempts (
  ip TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
