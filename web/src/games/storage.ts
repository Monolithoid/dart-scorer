/** The match in progress kept in the browser, so a reload does not lose it. */

import { DARTS_PER_VOLLEY, MAX_PLAYERS, type Dart, type Match } from "./match";

const KEY = "dart-scorer.match.v1";

export interface SavedMatch {
  game: "501";
  doubleOut: boolean;
  match: Match;
}

export function saveMatch(saved: SavedMatch | null): void {
  try {
    if (saved) localStorage.setItem(KEY, JSON.stringify(saved));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage disabled: the match lasts until the page is closed.
  }
}

export function loadMatch(): SavedMatch | null {
  try {
    return parseMatch(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

/** The match written in a saved text, or null if it is absent or unusable. */
export function parseMatch(text: string | null): SavedMatch | null {
  try {
    const saved = JSON.parse(text ?? "null") as SavedMatch | null;
    if (saved?.game !== "501" || typeof saved.doubleOut !== "boolean") return null;
    const { players, volleys, current } = saved.match;
    const usable =
      Array.isArray(players) &&
      players.length >= 1 &&
      players.length <= MAX_PLAYERS &&
      players.every((name) => typeof name === "string") &&
      Array.isArray(volleys) &&
      volleys.every(isVolley) &&
      isVolley(current);
    return usable ? saved : null;
  } catch {
    return null;
  }
}

function isVolley(volley: unknown): boolean {
  return Array.isArray(volley) && volley.length <= DARTS_PER_VOLLEY && volley.every(isDart);
}

function isDart(dart: Dart | null): boolean {
  if (typeof dart !== "object" || dart === null) return false;
  const { tip } = dart;
  return tip === null || (Number.isFinite(tip?.x) && Number.isFinite(tip?.y));
}
