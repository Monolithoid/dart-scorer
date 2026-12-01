/**
 * What every game shares: players throwing volleys of darts. A match is the
 * list of its volleys; each game's rules derive the whole situation from it.
 */

import { scoreAt, type Score } from "../board";
import type { Point } from "../homography";

export const DARTS_PER_VOLLEY = 3;
export const MAX_PLAYERS = 8;

/** A thrown dart: its tip in board millimetres, or null if it missed the board. */
export interface Dart {
  tip: Point | null;
}

export interface Match {
  players: string[];
  /** Validated volleys, in order. The rules say who threw each one. */
  volleys: Dart[][];
  /** Darts of the volley being played. */
  current: Dart[];
}

/** The situation of a match according to the rules of its game. */
export interface Situation {
  /** One short score per player, to display. */
  scores: string[];
  /** A line about each player, in games that have one. */
  details?: string[];
  /** In tug of war, the highest number held by the first team. */
  rope?: number;
  /** Index of the player of the current volley. */
  player: number;
  /** Index of the winner, once the winning volley is validated. */
  winner: number | null;
  /** Whether the current volley takes no more darts, whatever their number. */
  closed: boolean;
  /** Number of darts of the current volley that count. */
  used: number;
  /** What the current volley leads to. */
  message: string;
}

export type Rules = (match: Match) => Situation;

export function newMatch(players: string[]): Match {
  return { players, volleys: [], current: [] };
}

export function dartScore({ tip }: Dart): Score {
  return tip ? scoreAt(tip.x, tip.y) : { ring: "miss", sector: null, points: 0 };
}

/** Short name of a score: "20", "D4", "T19", "25", "Bull" or "Miss". */
export function scoreLabel({ ring, sector }: Score): string {
  switch (ring) {
    case "bull":
      return "Bull";
    case "outer-bull":
      return "25";
    case "miss":
      return "Miss";
    case "double":
      return `D${sector}`;
    case "triple":
      return `T${sector}`;
    case "single":
      return String(sector);
  }
}

export function canAddDart(match: Match, rules: Rules): boolean {
  const { winner, closed } = rules(match);
  return winner === null && !closed && match.current.length < DARTS_PER_VOLLEY;
}

export function addDart(match: Match, dart: Dart, rules: Rules): Match {
  return canAddDart(match, rules) ? { ...match, current: [...match.current, dart] } : match;
}

export function moveDart(match: Match, index: number, dart: Dart): Match {
  return { ...match, current: match.current.map((d, i) => (i === index ? dart : d)) };
}

export function removeDart(match: Match, index: number): Match {
  return { ...match, current: match.current.filter((_, i) => i !== index) };
}

/** Validates the current volley. Darts not entered count as misses. */
export function nextVolley(match: Match, rules: Rules): Match {
  if (rules(match).winner !== null) return match;
  return { ...match, volleys: [...match.volleys, match.current], current: [] };
}

/** Whether the previous volley can be reopened without losing entered darts. */
export function canReopenVolley({ volleys, current }: Match): boolean {
  return volleys.length > 0 && current.length === 0;
}

/** Takes the last validated volley back, to correct it. */
export function reopenVolley(match: Match): Match {
  if (!canReopenVolley(match)) return match;
  return { ...match, volleys: match.volleys.slice(0, -1), current: match.volleys.at(-1)! };
}
