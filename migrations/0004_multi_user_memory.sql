-- Multi-user + continuous conversation + card library (docs/03 ADR-005, ADR-006; 01 §5, §10).
-- Existing single-user data is tagged user_id='__legacy__' (no email in a public repo);
-- the deployer claims it once afterwards (docs/06).

CREATE TABLE users (
  id TEXT PRIMARY KEY,            -- lowercase email
  email TEXT NOT NULL,
  name TEXT,
  picture TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

-- ---------- item_states: PK (user_id, item_id) ----------
CREATE TABLE item_states_v2 (
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  status TEXT NOT NULL,
  mastery REAL NOT NULL DEFAULT 0,
  due_at INTEGER NOT NULL,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_outcome TEXT,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  skills_seen TEXT NOT NULL DEFAULT '[]',
  fsrs TEXT NOT NULL,
  PRIMARY KEY (user_id, item_id)
);
INSERT INTO item_states_v2 (user_id,item_id,status,mastery,due_at,reps,lapses,last_outcome,last_seen_at,skills_seen,fsrs)
  SELECT '__legacy__',item_id,status,mastery,due_at,reps,lapses,last_outcome,last_seen_at,skills_seen,fsrs FROM item_states;
DROP TABLE item_states;
ALTER TABLE item_states_v2 RENAME TO item_states;
CREATE INDEX item_states_due ON item_states(user_id, due_at);

-- ---------- learner_profile: one row per user ----------
CREATE TABLE learner_profile_v2 (
  user_id TEXT PRIMARY KEY,
  daily_minutes INTEGER NOT NULL DEFAULT 12,
  furigana_mode TEXT NOT NULL DEFAULT 'unlearned',
  voice_mode INTEGER NOT NULL DEFAULT 0,
  tts_rate REAL NOT NULL DEFAULT 0.8,
  priority_unit TEXT,
  start_level TEXT NOT NULL DEFAULT 'auto',
  exam_date TEXT
);
INSERT INTO learner_profile_v2 (user_id,daily_minutes,furigana_mode,voice_mode,tts_rate,priority_unit,start_level,exam_date)
  SELECT '__legacy__',daily_minutes,furigana_mode,voice_mode,tts_rate,priority_unit,start_level,exam_date FROM learner_profile WHERE id=1;
DROP TABLE learner_profile;
ALTER TABLE learner_profile_v2 RENAME TO learner_profile;

-- ---------- learner_notes ----------
ALTER TABLE learner_notes ADD COLUMN user_id TEXT NOT NULL DEFAULT '__legacy__';
CREATE INDEX learner_notes_user ON learner_notes(user_id, active, created_at);

-- ---------- kb_edges_learned: unique per user ----------
CREATE TABLE kb_edges_learned_v2 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  rel TEXT NOT NULL,
  to_id TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, from_id, rel, to_id)
);
INSERT INTO kb_edges_learned_v2 (id,user_id,from_id,rel,to_id,note,created_at)
  SELECT id,'__legacy__',from_id,rel,to_id,note,created_at FROM kb_edges_learned;
DROP TABLE kb_edges_learned;
ALTER TABLE kb_edges_learned_v2 RENAME TO kb_edges_learned;

-- ---------- sessions: owner + memory ----------
ALTER TABLE sessions ADD COLUMN user_id TEXT NOT NULL DEFAULT '__legacy__';
ALTER TABLE sessions ADD COLUMN digest TEXT;            -- learning journal entry (02 §2.3)
ALTER TABLE sessions ADD COLUMN compact TEXT;           -- folded summary of older turns (02 §8)
ALTER TABLE sessions ADD COLUMN compact_upto INTEGER;   -- last chat_messages.seq folded into `compact`
DROP INDEX IF EXISTS sessions_date;
CREATE INDEX sessions_user ON sessions(user_id, started_at);

-- ---------- chat_messages: one row per UIMessage (was one JSON blob per session) ----------
CREATE TABLE chat_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  parts TEXT NOT NULL,            -- UIMessage parts JSON
  created_at INTEGER NOT NULL
);
CREATE INDEX chat_messages_user ON chat_messages(user_id, seq);
CREATE INDEX chat_messages_session ON chat_messages(session_id, seq);
INSERT OR IGNORE INTO chat_messages (id,user_id,session_id,role,parts,created_at)
  SELECT COALESCE(json_extract(j.value,'$.id'), lower(hex(randomblob(8)))),
         '__legacy__', m.session_id, json_extract(j.value,'$.role'),
         json_extract(j.value,'$.parts'), s.started_at + CAST(j.key AS INTEGER)
  FROM messages m
  JOIN sessions s ON s.id = m.session_id
  JOIN json_each(m.data) j
  WHERE NOT (json_extract(j.value,'$.role') = 'assistant' AND json_array_length(json_extract(j.value,'$.parts')) = 0)
  ORDER BY s.started_at, CAST(j.key AS INTEGER);
DROP TABLE messages;

-- ---------- attempts ----------
ALTER TABLE attempts ADD COLUMN user_id TEXT NOT NULL DEFAULT '__legacy__';
CREATE INDEX attempts_user ON attempts(user_id, created_at);

-- ---------- card_library: shared teaching content, generated once ----------
CREATE TABLE card_library (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,             -- word | kanji | grammar | compare | conjugation
  key TEXT NOT NULL,              -- curriculum item id, or normalized title
  title TEXT NOT NULL,
  item_ids TEXT NOT NULL DEFAULT '[]',
  content TEXT NOT NULL,          -- the show_* tool input
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (kind, key)
);
INSERT OR IGNORE INTO card_library (id,kind,key,title,item_ids,content,created_at,updated_at)
  SELECT 'lib-' || id,
         CASE json_extract(front,'$.tool')
           WHEN 'show_word_card' THEN 'word'
           WHEN 'show_kanji_card' THEN 'kanji'
           WHEN 'show_grammar_card' THEN 'grammar' END,
         json_extract(front,'$.input.item_id'), title, item_ids, json_extract(front,'$.input'), created_at, created_at
  FROM cards
  WHERE kind='concept'
    AND json_extract(front,'$.tool') IN ('show_word_card','show_kanji_card','show_grammar_card')
    AND json_extract(front,'$.input.item_id') IS NOT NULL
  ORDER BY created_at;

-- ---------- cards: owner, library link, dedupe keys ----------
CREATE TABLE cards_v2 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,             -- question | concept | qa
  library_id TEXT,                -- concept cards: card_library.id
  qa_key TEXT,                    -- qa cards: normalized question
  session_id TEXT NOT NULL,
  title TEXT NOT NULL,
  skill TEXT,
  item_ids TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]',
  last_outcome TEXT,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  flagged INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 1
);
INSERT INTO cards_v2 (id,user_id,kind,session_id,title,skill,item_ids,tags,last_outcome,front,back,flagged,created_at,updated_at)
  SELECT id,'__legacy__',kind,session_id,title,skill,item_ids,tags,last_outcome,front,back,flagged,created_at,created_at FROM cards;
DROP TABLE cards;
ALTER TABLE cards_v2 RENAME TO cards;
CREATE INDEX cards_user ON cards(user_id, updated_at);
CREATE UNIQUE INDEX cards_user_library ON cards(user_id, library_id) WHERE library_id IS NOT NULL;
CREATE UNIQUE INDEX cards_user_qa ON cards(user_id, qa_key) WHERE qa_key IS NOT NULL;

-- ---------- usage: per user per day ----------
CREATE TABLE usage_v2 (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  turns INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date)
);
INSERT INTO usage_v2 (user_id,date,turns) SELECT '__legacy__',date,turns FROM usage;
DROP TABLE usage;
ALTER TABLE usage_v2 RENAME TO usage;
