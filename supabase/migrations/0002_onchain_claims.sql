-- x1.world leaderboard: on-chain verified claims + single-use runs.
-- Apply once in the Supabase SQL editor. Safe to re-run.
--
-- Keep verified as the legacy wallet eligibility flag during rollout.
-- Only a server-checked tx_sig indicates an on-chain inscription.
alter table public.leaderboard add column if not exists tx_sig text;

-- 2. Each run token's id can be claimed exactly once (insert-or-ignore on rid).
create table if not exists public.run_claims (
  rid        text primary key,
  wallet     text not null,
  created_at timestamptz not null default now()
);

-- Service-role only, same as leaderboard: no anon/authenticated policies.
alter table public.run_claims enable row level security;

-- Run tokens expire, so old claim ids can be pruned any time, e.g.:
--   delete from public.run_claims where created_at < now() - interval '7 days';
