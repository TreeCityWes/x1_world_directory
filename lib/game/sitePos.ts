import type { Region } from "@/lib/regions";

/**
 * Where a project site sits during a run. Classic runs use each region's fixed
 * spot on the globe. The big world (`?world=big`) is too large for that — the
 * next site could be a minute's walk away — so each newly offered site is
 * dropped a few steps from the player instead, and remembered here.
 */
const overrides = new Map<string, [number, number, number]>();

export function siteDir(region: Region): readonly [number, number, number] {
  return overrides.get(region.id) ?? region.dir;
}
export function setSiteDir(id: string, dir: [number, number, number]) {
  overrides.set(id, dir);
}
export function clearSiteDirs() {
  overrides.clear();
}
