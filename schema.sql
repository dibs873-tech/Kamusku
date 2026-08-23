-- ============================================================
-- KBBL — Supabase / Postgres schema
-- Run this ONCE in Supabase Dashboard -> SQL Editor -> New query.
-- Safe to re-run: every statement uses IF NOT EXISTS / CREATE OR REPLACE.
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- ENTRIES (dictionary words) + child tables
-- ------------------------------------------------------------
create table if not exists entries (
  id               text primary key default gen_random_uuid()::text,
  word             text not null default '',
  pronunciation    text not null default '',
  status           text not null default 'DRAFT' check (status in ('DRAFT','OFFICIAL','ARCHIVED','REJECTED')),
  previous_status  text,
  notes            text not null default '',
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists meanings (
  id                   text primary key default gen_random_uuid()::text,
  entry_id             text not null references entries(id) on delete cascade,
  "order"              integer not null default 0,
  part_of_speech       text not null default '',
  label                text not null default '',
  definition           text not null default '',
  example              text not null default '',
  example_translation  text not null default ''
);

create table if not exists derived_words (
  id             text primary key default gen_random_uuid()::text,
  entry_id       text not null references entries(id) on delete cascade,
  "order"        integer not null default 0,
  word           text not null default '',
  pronunciation  text not null default '',
  meaning        text not null default ''
);

create table if not exists compound_words (
  id             text primary key default gen_random_uuid()::text,
  entry_id       text not null references entries(id) on delete cascade,
  "order"        integer not null default 0,
  word           text not null default '',
  pronunciation  text not null default '',
  meaning        text not null default ''
);

create table if not exists idioms (
  id                   text primary key default gen_random_uuid()::text,
  entry_id             text not null references entries(id) on delete cascade,
  "order"              integer not null default 0,
  phrase               text not null default '',
  meaning              text not null default '',
  example              text not null default '',
  example_translation  text not null default ''
);

create table if not exists proverbs (
  id         text primary key default gen_random_uuid()::text,
  entry_id   text not null references entries(id) on delete cascade,
  "order"    integer not null default 0,
  phrase     text not null default '',
  meaning    text not null default '',
  literal    text not null default ''
);

-- ------------------------------------------------------------
-- CATEGORIES (+ many-to-many link to entries)
-- ------------------------------------------------------------
create table if not exists categories (
  id               text primary key default gen_random_uuid()::text,
  name             text not null default '',
  description      text not null default '',
  status           text not null default 'DRAFT' check (status in ('DRAFT','OFFICIAL','ARCHIVED','REJECTED')),
  previous_status  text,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists entry_categories (
  entry_id     text not null references entries(id) on delete cascade,
  category_id  text not null references categories(id) on delete cascade,
  primary key (entry_id, category_id)
);

-- ------------------------------------------------------------
-- GRAMMAR RULES + WORD FORMATION RULES (same shape, kept separate
-- so each can evolve independently, e.g. word formation's "type")
-- ------------------------------------------------------------
create table if not exists grammar_rules (
  id               text primary key default gen_random_uuid()::text,
  name             text not null default '',
  explanation      text not null default '',
  exceptions       text not null default '',
  notes            text not null default '',
  status           text not null default 'DRAFT' check (status in ('DRAFT','OFFICIAL','ARCHIVED','REJECTED')),
  previous_status  text,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists grammar_examples (
  id          text primary key default gen_random_uuid()::text,
  rule_id     text not null references grammar_rules(id) on delete cascade,
  "order"     integer not null default 0,
  lunara      text not null default '',
  indonesian  text not null default ''
);

create table if not exists word_formation_rules (
  id               text primary key default gen_random_uuid()::text,
  name             text not null default '',
  type             text not null default '',
  explanation      text not null default '',
  exceptions       text not null default '',
  notes            text not null default '',
  status           text not null default 'DRAFT' check (status in ('DRAFT','OFFICIAL','ARCHIVED','REJECTED')),
  previous_status  text,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists word_formation_examples (
  id          text primary key default gen_random_uuid()::text,
  rule_id     text not null references word_formation_rules(id) on delete cascade,
  "order"     integer not null default 0,
  lunara      text not null default '',
  indonesian  text not null default ''
);

-- ------------------------------------------------------------
-- SAREN ALPHABET
-- ------------------------------------------------------------
create table if not exists alphabet_characters (
  id               text primary key default gen_random_uuid()::text,
  "order"          integer not null default 0,
  character        text not null default '',
  pronunciation    text not null default '',
  sound            text not null default '',
  char_type        text not null default '',
  examples         text not null default '',
  notes            text not null default '',
  status           text not null default 'DRAFT' check (status in ('DRAFT','OFFICIAL','ARCHIVED','REJECTED')),
  previous_status  text,
  version          integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ------------------------------------------------------------
-- CHANGELOG (read-only audit trail — never edited, only inserted)
-- ------------------------------------------------------------
create table if not exists changelog (
  id               text primary key default gen_random_uuid()::text,
  "timestamp"      timestamptz not null default now(),
  entity_type      text not null,
  entity_id        text,
  entity_name      text,
  action           text not null,
  field            text,
  previous_value   text,
  new_value        text,
  description      text
);

-- ------------------------------------------------------------
-- LANGUAGE SETTINGS (single row — id is always 1)
-- ------------------------------------------------------------
create table if not exists settings (
  id                    integer primary key default 1,
  language_name         text not null default 'Lunara',
  language_code         text not null default 'lun',
  writing_system_name   text not null default 'Saren',
  description           text not null default '',
  language_version      text not null default '0.1.0',
  parts_of_speech       jsonb not null default '[]',
  usage_labels          jsonb not null default '[]',
  char_types            jsonb not null default '[]',
  constraint settings_singleton check (id = 1)
);

insert into settings (id, parts_of_speech, usage_labels, char_types)
values (1,
  '[{"id":"n","abbr":"n","label":"nomina"},{"id":"v","abbr":"v","label":"verba"},{"id":"a","abbr":"a","label":"adjektiva"},{"id":"adv","abbr":"adv","label":"adverbia"},{"id":"pron","abbr":"pron","label":"pronomina"},{"id":"num","abbr":"num","label":"numeralia"},{"id":"prep","abbr":"prep","label":"preposisi"},{"id":"konj","abbr":"konj","label":"konjungsi"},{"id":"interj","abbr":"interj","label":"interjeksi"},{"id":"part","abbr":"part","label":"partikel"}]'::jsonb,
  '[{"id":"cak","label":"cak (cakapan)"},{"id":"kasar","label":"kasar"},{"id":"hormat","label":"hormat"},{"id":"arkais","label":"arkais"},{"id":"kiasan","label":"kiasan"},{"id":"ilmiah","label":"ilmiah"},{"id":"sastra","label":"sastra"}]'::jsonb,
  '["vokal","konsonan","diakritik","angka","tanda baca"]'::jsonb
)
on conflict (id) do nothing;

-- ------------------------------------------------------------
-- INDEXES
-- ------------------------------------------------------------
create index if not exists idx_entries_status on entries(status);
create index if not exists idx_meanings_entry on meanings(entry_id);
create index if not exists idx_derived_entry on derived_words(entry_id);
create index if not exists idx_compound_entry on compound_words(entry_id);
create index if not exists idx_idioms_entry on idioms(entry_id);
create index if not exists idx_proverbs_entry on proverbs(entry_id);
create index if not exists idx_entrycat_entry on entry_categories(entry_id);
create index if not exists idx_entrycat_cat on entry_categories(category_id);
create index if not exists idx_categories_status on categories(status);
create index if not exists idx_grammar_status on grammar_rules(status);
create index if not exists idx_grammar_examples_rule on grammar_examples(rule_id);
create index if not exists idx_wf_status on word_formation_rules(status);
create index if not exists idx_wf_examples_rule on word_formation_examples(rule_id);
create index if not exists idx_alphabet_status on alphabet_characters(status);
create index if not exists idx_changelog_entity on changelog(entity_id);
create index if not exists idx_changelog_timestamp on changelog("timestamp" desc);

-- ------------------------------------------------------------
-- ROW LEVEL SECURITY
-- Every table is locked to the secret key only (used exclusively by
-- KBBL's own /api server-side code). No policies are created for the
-- anon/authenticated roles on purpose: the browser never talks to
-- Supabase's data API directly, only to KBBL's own /api routes, which
-- use the secret key and therefore bypass RLS entirely. This keeps the
-- database unreachable even if someone extracts the publishable key
-- from the page (that key is only ever used for login).
-- ------------------------------------------------------------
alter table entries enable row level security;
alter table meanings enable row level security;
alter table derived_words enable row level security;
alter table compound_words enable row level security;
alter table idioms enable row level security;
alter table proverbs enable row level security;
alter table categories enable row level security;
alter table entry_categories enable row level security;
alter table grammar_rules enable row level security;
alter table grammar_examples enable row level security;
alter table word_formation_rules enable row level security;
alter table word_formation_examples enable row level security;
alter table alphabet_characters enable row level security;
alter table changelog enable row level security;
alter table settings enable row level security;
