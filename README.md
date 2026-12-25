# x1.world 🌐

An **unofficial, fan-made** interactive explorer for the **X1 ecosystem** — the
SVM-compatible Layer 1 from the X1 Foundation.

A little **ninja** (blue headband, gold katanas — x1.ninja energy) stands on top
of a dark, glowing network-world under a starry sky. **You drive it**: walking
rotates the planet beneath the ninja's feet. Walk up to a glowing beacon and its
project card opens — screenshot, category, builder, and a link out. Every beacon
is a real X1 ecosystem project.

And it's a game: **X1 Ninja Survivors** — a Vampire-Survivors run on the globe.
Pick one of four characters (X1 Ninja, Jack Levin, THEO, CAPY), survive the
crypto bestiary (bugs, gas wisps, rugs, THE WHALE), capture 12 zones in the big world (or every site in classic), slay the final boss, then post a wallet-signed score for free. A separate optional X1 mainnet
Memo permanently publishes the name and score for a network fee.
A Memo records a claim. It does not establish how the run was played.

## One More Block

The independent arcade game at `/one-more-block` uses a shared Rust simulation
in WASM and the X1 program. Practice needs no wallet. Funded runs default to
testnet. Start with [game setup](onchain/README.md) and follow the
[mainnet release gates](onchain/MAINNET.md). Preserve access to
`/one-more-block/recover.html` during maintenance.

The globe game uses [a separate leaderboard rollout](supabase/ROLLOUT.md).
Its ranked layout uses the ordered IDs in `lib/game/arena-v1.json`. Directory
additions and availability changes do not move ranked sites. Change this
roster only with a reviewed board transition. Historical audits describe
the revision at review time. Use the release runbooks for current operations.

## Run it

```bash
npm install
npm run dev     # http://localhost:3000
npm run build   # production build
```

Desktop first: **WASD / arrows** to walk · **drag** to spin · **E** (or click a
beacon) to inspect · **Esc** or walk away to close.

> Heads-up: browsers pause WebGL rendering in hidden tabs — the world only
> animates while the tab is visible.

## Add / edit projects

1. Edit **`projects.json`** in the repo root (category, project, domain, builder).
2. Run `node scripts/check-sites.js` — headless Chromium visits every site,
   captures a real screenshot into `public/projects/`, and writes up/down
   status to `lib/site-status.json`. **Down sites are automatically hidden
   from the globe** (x1.world itself is exempt).
3. `node scripts/gen-screenshots.js` generates placeholder shots for anything
   not yet captured.

Landmarks are placed automatically (Fibonacci sphere), so the list can grow
without any layout work. Re-run the checker whenever you want fresh
screenshots or a health re-check.

## Where things live

- `components/Experience.tsx` — canvas root: stars, lighting, suspense, post
- `components/three/Planet.tsx` — the world, movement/inertia, proximity, beacons
- `components/three/Character.tsx` + `CharacterBody.tsx` — playable characters
  (procedural ninja + GLB bodies for Jack / THEO / CAPY)
- `components/three/Rig.tsx` — camera framing + mouse drift
- `components/ui/` — HUD overlay, side panel console, project card
- `components/game/` — X1 Ninja Survivors: `GameLayer.tsx` (rendering; simulation is in `lib/game/sim.ts`),
  `GameHUD.tsx` (menus/cards/toasts), `Mobs.tsx` (procedural enemies),
  `Nemesis.tsx`, `CharacterPreview.tsx` (select-screen turntable)
- `lib/gameStore.ts` — run state, difficulties, upgrades + evolutions, scoring
- `lib/characters.ts` — playable character registry (stats, weapons, colors)
- `lib/leaderboard.ts` + `app/api/leaderboard/` — Supabase global leaderboard
- `lib/leaderboard.ts` — inscribe your score on X1 mainnet (SPL memo)
- `lib/profile.ts` — name + wallet connect (X1 Wallet / Backpack / Phantom)
- `lib/regions.ts` — projects.json → placed regions
- `scripts/` — site checker + GLB pipeline (`strip-models`, `pose-bake`,
  `smooth-model`); the checker needs `npx playwright install chromium` once
  (playwright-core ships without a browser)
- `docs/` — concept, design language, X1 facts, build plan (historical)
- `ninja_game/` — earlier standalone 2D prototype; not built or imported

_Not affiliated with the X1 Foundation. A fan tribute._

## Audit and checks

See [the October 3 audit](docs/AUDIT-2026-10-03.md) for implemented fixes,
security limits, and the prioritized gameplay backlog.

```bash
npm run test
npm run lint
npm run typecheck
npm run build
npm run smoke
```

Set `SMOKE_WORLD=classic` to smoke-test the original planet. The default is the
big world. During play, Esc/P pauses; leaving the window pauses automatically.
Each run has one upgrade reroll, with evolution recipes available in the upgrade
and pause screens.

## First run and local database

Choose **Practice controls** for a safe, unranked walkthrough of movement,
automatic attacks, XP coins, dash and zone capture. Classic links to the
big-world practice arena. Practice preserves unclaimed scores and awards no
ranked stats or badges. Completed practice can be replayed from the menu.

Results now include your saved build, cause of death, nearest evolution and a
next-attempt target. **Review run** reopens an unclaimed recap after a refresh.
Big and classic pending scores have separate session-storage keys. Cosmetic
badges track first capture, evolution and victory on this device.

```bash
npm run db:up       # isolated local Postgres + PostgREST; Docker required
npm run dev        # restart after db:up to load .env.local
npm run test:db    # real database claim/retry/delete/permission checks
npm run db:status
npm run db:stop     # retains the database volume
```

See [local database setup](scripts/local-db/README.md) and
[first-run verification](docs/FIRST-RUN-2026-10-03.md). A real wallet extension
and funded X1 transaction still need a separate release check. Competitive
prizes remain gated on stronger, server-verifiable anti-cheat.
