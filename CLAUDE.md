@AGENTS.md

# x1.world

Unofficial, fan-made marketing experience for **X1** (the SVM-compatible Layer 1
from the X1 Foundation / Jack Levin). We own the `x1.world` domain.

**Read `docs/` before building anything:**

- `docs/CONCEPT.md` — the vision: a walkable blue globe where the player drives a
  little character around a small planet; each region is a real X1 ecosystem
  project that shows a proximity card. Reference sketch: `x1world-sketch.png`.
- `docs/DESIGN.md` — palette, type, motion language, 3D art direction.
- `docs/X1-FACTS.md` — accurate facts about X1 for copy (verify before shipping).
- `docs/BUILD-PLAN.md` — stack, folder structure, phased build order, open decisions.

**Status:** SHIPPED and live. Two modes share one canvas:

1. **Explore** — the walkable globe: 50+ real X1 ecosystem projects as beacons,
   proximity cards, project directory below the fold (`components/three/*`,
   `components/ui/*`, `lib/regions.ts`).
2. **X1 Ninja Survivors** (the default landing mode) — a Vampire-Survivors run
   on the globe: 4 playable characters (`lib/characters.ts`), capture all sites
   + slay the final boss to win, Supabase leaderboard + claim-score-on-X1.
   Logic lives in `lib/game/*` (`sim.ts` steps at a fixed 120 Hz; `world.ts`
   holds the pools). `components/game/GameLayer.tsx` only syncs meshes, and
   crowds draw through instanced batches in `components/game/render/`. Score
   claims: `lib/gameStore.ts`, `lib/leaderboard.ts`, `lib/onchain.ts`,
   `lib/runToken.ts`, `lib/profile.ts`.

`ninja_game/` is an EARLIER standalone 2D prototype — not imported or built by
the Next.js app. Treat the embedded 3D game as the product.

**Big world — the default (classic lives on at `?world=classic`):** the same run on a radius-20 planet (vs 2.4) with a
3/4 chase camera, fog, matte ground and instanced rocks/crystals/monoliths
(`components/three/GroundProps.tsx`). All sim angles go through `arc()` in
`lib/game/scale.ts` so ranges and speeds keep their classic surface distance.
Big runs need 12 sites, drop each offered site 3–6.5 wu from the player
(`lib/game/sitePos.ts`), and move 20% faster. Big runs are RANKED on their own
board: the run token binds `world` (`lib/runToken.ts`), rows carry a `world`
column (`supabase/migrations/0003_world.sql`, member key `w:wallet:diff:big`),
and the server applies `WORLD_RULES` in `lib/scoreFormula.ts` — a win needs 12
captures, the win bonus scales to 12, and `captured * 5 > t + 2` is refused as
`captures_too_fast` (each zone takes 5 s of sim time to hold). Until 0003 is
applied, big claims return `board_migration_pending` (the run stays claimable)
and classic keeps working on legacy rows. Local bests/PBs use a `_big` key
suffix. `BIG`/`WORLD` are client-only (false/classic on the server) — read
them in effects in anything that can SSR. The menu links between worlds.
Combat (big only): Space/Shift or the mobile DASH
button dashes with i-frames; sites are gold zones you hold for 5 s while
waves spawn (`stepZones` in `sim.ts`); gremlins become spitters (dodgeable
globs) and rugs become chargers (red lane telegraph, then a straight charge).
FX live in `components/game/render/BigWorldFX.tsx`, HUD in
`components/game/hud/BigWorldHUD.tsx`, tuning knobs in `scale.ts`.
Art pass (big only): each open site is a beacon (accent light column + a
billboarded holo of the project screenshot, fog-piercing) in `BigWorldFX.tsx`;
triplanar hex grid + macro colour variation on the ground (`Planet.tsx`); props
are culled from active zones and dither out near the camera (`GroundProps.tsx`);
sky-blue fog that bleeds crimson in the finale (`Rig.tsx`); fresnel rim on the
hero (`Character.tsx`); mobs draw ×`MOB_VIS_SCALE`, glowing pickups/globs skip
fog. Juice: dash trail, capture burst + camera punch, charger-ram knockback +
directional camera kick (`kick()` in `sim.ts`). The dash spends a fixed arc
budget per burst, so slow frames cannot make it overshoot.
Classic gameplay is untouched. The user picked big as the default (2026-10-03).

**Stack:** Next.js (App Router, TS, Tailwind v4) · three · @react-three/fiber ·
@react-three/drei · zustand · framer-motion. (gsap/lenis were planned but never
installed — ignore mentions in older docs.)

**Gotcha:** this is a newer Next.js — `ssr: false` dynamic imports must live in a
Client Component (see `components/ExperienceLoader.tsx`). Check
`node_modules/next/dist/docs/` before assuming old APIs.

**Open audits (read the latest first):**
- `FOLLOWUP-REVIEW.md` — **start here.** Its "Revamp status" table maps where
  things live after the engine split and score-path rebuild. Every finding in
  it is resolved. Supersedes the others on current-tree status.
- `GLM-REVIEW.md`, `GROK-REVIEW.md`, `CODEX-REVIEW.md` — the original three
  passes; historical. GROK §4 is the canonical list of still-open *design*
  decisions (site-route solving, character balance, daily seed). Score
  integrity is closed.
Check items off as you resolve them; don't let these go stale like `HANDOFF.md`
did.

**Design review:** `GLM-ENEMY-DESIGN.md` — 3D enemy cast + sprite/texture
critique with concrete proposals (Bug recolor off CAPY-green, Nemesis-as-reskin
of the selected hero, unify canvas text on Geist Mono, drop literal word
decals, whale accessory, rug pull-lunge).
