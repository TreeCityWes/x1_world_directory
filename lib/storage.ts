/** Preferences must never prevent playing when browser storage is blocked/full. */
export function readLocal(key: string): string | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(key, value);
  } catch {
    // The current session still works; persistence is optional.
  }
}

export function readBest(key: string): number {
  const n = Number(readLocal(key));
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

export function removeLocal(key: string): void {
  try {
    if (typeof window !== "undefined") window.localStorage.removeItem(key);
  } catch {
    // Storage may be disabled by the browser.
  }
}
