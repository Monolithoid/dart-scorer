/** The match in progress kept in the browser, so a reload does not lose it. */

import { SECTORS } from "../board";
import { MIN_PLAYERS } from "./killer";
import { DARTS_PER_VOLLEY, MAX_PLAYERS, type Dart } from "./match";
import type { SavedMatch } from "./setup";

const KEY = "dart-scorer.match.v1";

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
    if (!saved) return null;
    const { players, volleys, current } = saved.match;
    const usable =
      Array.isArray(players) &&
      players.length >= 1 &&
      players.length <= MAX_PLAYERS &&
      players.every((name) => typeof name === "string") &&
      Array.isArray(volleys) &&
      volleys.every(isVolley) &&
      isVolley(current) &&
      isSetUp(saved);
    return usable ? saved : null;
  } catch {
    return null;
  }
}

/** Whether the settings of the game are sound. */
function isSetUp(saved: SavedMatch): boolean {
  if (saved.game === "501") {
    const { doubleOut, played = [] } = saved;
    return (
      typeof doubleOut === "boolean" &&
      Array.isArray(played) &&
      played.every((setting) => typeof setting === "boolean")
    );
  }
  if (saved.game === "clock") return true;
  if (saved.game === "tug") {
    const { teams, first, match } = saved;
    return (
      match.players.length === 2 &&
      (first === 0 || first === 1) &&
      Array.isArray(teams) &&
      teams.length === 2 &&
      teams.every((team) => Array.isArray(team) && team.every((name) => typeof name === "string"))
    );
  }
  if (saved.game !== "killer") return false;
  const { sectors, match } = saved;
  return (
    match.players.length >= MIN_PLAYERS &&
    Array.isArray(sectors) &&
    sectors.length <= match.players.length &&
    new Set(sectors).size === sectors.length &&
    sectors.every((sector) => (SECTORS as readonly number[]).includes(sector))
  );
}

function isVolley(volley: unknown): boolean {
  return Array.isArray(volley) && volley.length <= DARTS_PER_VOLLEY && volley.every(isDart);
}

function isDart(dart: Dart | null): boolean {
  if (typeof dart !== "object" || dart === null) return false;
  const { tip } = dart;
  return tip === null || (Number.isFinite(tip?.x) && Number.isFinite(tip?.y));
}
