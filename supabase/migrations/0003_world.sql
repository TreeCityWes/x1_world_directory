-- x1.world leaderboard: separate boards per world.
-- Apply once in the Supabase SQL editor, after 0002. Safe to re-run.
--
-- The big planet is the default game; the original small planet lives on at
-- ?world=classic. Their scores aren't comparable (a big win is 12 held zones,
-- a classic win ~67 pad touches), so each row says which world it came from.
--
-- Until this is applied the API keeps the classic board working on legacy
-- rows and refuses big-world claims (`board_migration_pending`) rather than
-- writing them onto the classic board. Every existing row is a classic run.

alter table public.leaderboard add column if not exists world text not null default 'classic';

-- member keys stay unique: classic keeps `w:<wallet>:<diff>`, big rows use
-- `w:<wallet>:<diff>:big` (lib/boardStore.ts memberKey)
create index if not exists leaderboard_world_score_idx on public.leaderboard (world, score desc);
