"use client";

import { navigateRadios } from "@/lib/useKeyboard";

import { useEffect } from "react";
import { CHARACTERS, CHARACTER_ORDER, type WeaponKind } from "@/lib/characters";
import CharacterPreview from "@/components/game/CharacterPreview";
import { useGame } from "@/lib/gameStore";
import { preloadCharacterModel } from "@/lib/preloadCharacter";

const WEAPON_GLYPH: Record<WeaponKind, string> = {
  shuriken: "✦",
  xcoin: "◎",
  pulse: "⌁",
  slash: "⚔",
};

function StatBar({ label, v, accent }: { label: string; v: number; accent: string }) {
  const pct = Math.round(Math.min(1, v / 1.6) * 100);
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-16 shrink-0 text-ink-dim">{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: accent }} />
      </div>
    </div>
  );
}

/** Hero select: roster row + live 3D preview + the one-paragraph pitch. */
export function CharacterSelect() {
  const selected = useGame((s) => s.character);
  const setCharacter = useGame((s) => s.setCharacter);
  const ch = CHARACTERS[selected];
  const accent = ch.colors.band;
  const roster = CHARACTER_ORDER.filter((id) => CHARACTERS[id].unlocked);

  useEffect(() => {
    preloadCharacterModel(selected);
  }, [selected]);

  return (
    <div>
      <div className="grid grid-cols-4 gap-2" role="radiogroup" onKeyDown={navigateRadios} aria-label="Hero">
        {roster.map((id) => {
          const c = CHARACTERS[id];
          const sel = id === selected;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              tabIndex={sel ? 0 : -1}
              aria-checked={sel}
              onClick={() => !sel && setCharacter(id)}
              className={`rounded-xl px-2 py-2.5 text-center ring-1 transition-colors ${
                sel ? "bg-white/[0.07]" : "ring-white/10 hover:ring-white/30"
              }`}
              style={sel ? { boxShadow: `inset 0 0 0 1.5px ${c.colors.band}` } : undefined}
            >
              <span className="block text-xl leading-none" style={{ color: c.colors.band }}>
                {WEAPON_GLYPH[c.weapon.kind]}
              </span>
              <span className="mt-1.5 block truncate text-sm font-semibold">{c.name}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 grid grid-cols-[180px_1fr] gap-4 max-sm:grid-cols-[120px_1fr] max-sm:gap-3">
        <div
          className="relative h-48 overflow-hidden rounded-xl max-sm:h-36"
          style={{
            background: `radial-gradient(ellipse 140% 100% at 50% 30%, ${accent}30 0%, ${accent}12 50%, rgba(10,14,30,0.9) 90%)`,
          }}
        >
          <CharacterPreview charId={selected} />
        </div>
        <div className="min-w-0 text-left">
          <p className="font-display text-xl font-bold leading-tight">{ch.name}</p>
          <p className="text-sm" style={{ color: accent }}>
            {ch.archetype}
          </p>
          <p className="mt-2 text-sm leading-snug">
            <span className="font-semibold">{ch.weapon.name}.</span>{" "}
            <span className="text-ink-dim">{ch.weapon.desc}</span>
          </p>
          <p className="mt-1 text-sm text-ink-dim max-sm:hidden">{ch.passive}</p>
          <div className="mt-3 space-y-1">
            <StatBar label="Health" v={ch.hp} accent={accent} />
            <StatBar label="Damage" v={ch.dmg} accent={accent} />
            <StatBar label="Speed" v={ch.speed} accent={accent} />
          </div>
        </div>
      </div>
    </div>
  );
}
