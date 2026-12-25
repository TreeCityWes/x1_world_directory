-- Standalone LOCAL bootstrap. Not a migration for an existing hosted project.
-- Credentials in compose.yml are deliberately local-only; ports bind loopback.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login noinherit password 'x1world-local-only';
grant anon, authenticated, service_role to authenticator;
grant usage on schema public to anon, authenticated, service_role;
revoke create on schema public from public;

create table public.leaderboard (
  member text primary key,
  name text not null,
  wallet text not null,
  score integer not null check (score >= 0),
  diff text not null check (diff in ('normal', 'hard', 'cursed')),
  verified boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.leaderboard enable row level security;
\i /migrations/0002_onchain_claims.sql
\i /migrations/0003_world.sql
grant select, insert, update, delete on public.leaderboard, public.run_claims to service_role;
revoke all on public.leaderboard, public.run_claims from public, anon, authenticated;
