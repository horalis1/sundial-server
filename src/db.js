import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let impl = null;

const SCHEMA = `
create table if not exists parents (
  id text primary key,
  email text unique not null,
  password_hash text not null,
  pin_hash text,
  created_at timestamptz not null default now()
);
create table if not exists children (
  id text primary key,
  parent_id text not null references parents(id) on delete cascade,
  name text not null,
  color text not null,
  timezone text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists devices (
  id text primary key,
  child_id text not null references children(id) on delete cascade,
  name text not null,
  token_hash text unique not null,
  last_seen timestamptz,
  agent_version text,
  flags jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table if not exists pairing_codes (
  code text primary key,
  child_id text not null references children(id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists schedules (
  child_id text not null references children(id) on delete cascade,
  weekday int not null,
  daily_limit_min int,
  ranges jsonb not null,
  primary key (child_id, weekday)
);
create table if not exists app_rules (
  child_id text not null references children(id) on delete cascade,
  app_key text not null,
  display_name text,
  mode text not null,
  daily_limit_min int,
  primary key (child_id, app_key)
);
create table if not exists seen_apps (
  child_id text not null references children(id) on delete cascade,
  app_key text not null,
  display_name text,
  icon_png text,
  first_seen timestamptz not null default now(),
  primary key (child_id, app_key)
);
create table if not exists usage (
  child_id text not null references children(id) on delete cascade,
  date text not null,
  app_key text not null,
  seconds int not null default 0,
  primary key (child_id, date, app_key)
);
create table if not exists time_requests (
  id text primary key,
  child_id text not null references children(id) on delete cascade,
  device_id text,
  kind text not null,
  app_key text,
  app_name text,
  minutes int not null,
  message text,
  date text not null,
  status text not null default 'pending',
  granted_min int,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists time_requests_child on time_requests (child_id, created_at);
create table if not exists extensions (
  id text primary key,
  child_id text not null references children(id) on delete cascade,
  date text not null,
  kind text not null,
  app_key text,
  minutes int not null,
  granted_at timestamptz not null default now()
);
create index if not exists extensions_child on extensions (child_id, date);
create table if not exists kv (
  key text primary key,
  value text not null
);
alter table parents add column if not exists recent_minutes jsonb not null default '[]'::jsonb;
alter table parents add column if not exists theme text not null default 'system';
alter table parents add column if not exists accent text not null default '#2457C5';
alter table children add column if not exists unlock_secret text;
alter table parents add column if not exists weekly_report boolean not null default true;
alter table app_rules add column if not exists hours jsonb;
create table if not exists push_subscriptions (
  endpoint text primary key,
  parent_id text not null references parents(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  label text,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_parent on push_subscriptions (parent_id);
create table if not exists unlock_codes (
  child_id text not null references children(id) on delete cascade,
  date text not null,
  seq int not null,
  minutes int not null,
  created_at timestamptz not null default now(),
  used_at timestamptz,
  used_device text,
  primary key (child_id, date, seq)
);
`;

export async function initDb() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 10000,
      ssl: /sslmode=disable/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
    });
    impl = {
      kind: 'postgres',
      query: (sql, params) => pool.query(sql, params),
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const here = dirname(fileURLToPath(import.meta.url));
    const dir = process.env.PGLITE_DIR || join(here, '..', '.data', 'pglite');
    if (dir !== 'memory://') mkdirSync(dir, { recursive: true });
    const db = new PGlite(dir);
    await db.waitReady;
    impl = {
      kind: 'pglite',
      query: (sql, params) => db.query(sql, params),
      exec: (sql) => db.exec(sql),
      close: () => db.close(),
    };
  }
  await impl.exec(SCHEMA);
  return impl.kind;
}

export function query(sql, params = []) {
  return impl.query(sql, params);
}

export async function one(sql, params = []) {
  const r = await impl.query(sql, params);
  return r.rows[0] || null;
}

export async function many(sql, params = []) {
  const r = await impl.query(sql, params);
  return r.rows;
}

export async function closeDb() {
  if (impl) await impl.close();
}

export async function kvGet(key) {
  const row = await one('select value from kv where key = $1', [key]);
  return row ? row.value : null;
}

export async function kvSetIfMissing(key, value) {
  await query('insert into kv (key, value) values ($1, $2) on conflict (key) do nothing', [key, value]);
  return kvGet(key);
}

export async function kvSet(key, value) {
  await query('insert into kv (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, value]);
}
