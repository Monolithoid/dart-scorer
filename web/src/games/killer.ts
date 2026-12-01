/**
 * Killer: each player owns a sector. Hitting your own sector gives lives back,
 * hitting an opponent's takes theirs; the last player alive wins.
 */

import { SECTORS } from "../board";
import { dartScore, type Dart, type Match, type Rules } from "./match";

export const LIVES = 3;
export const MIN_PLAYERS = 2;

/** The sector a drafting dart gives, or null if it must be thrown again. */
export function draftSector(taken: readonly number[], dart: Dart): number | null {
  const { sector } = dartScore(dart);
  return sector !== null && !taken.includes(sector) ? sector : null;
}

/** A free sector, chosen by `random`, a number in [0, 1). */
export function randomSector(taken: readonly number[], random: number): number {
  const free = SECTORS.filter((sector) => !taken.includes(sector));
  return free[Math.floor(random * free.length)];
}

interface Replay {
  lives: number[];
  player: number;
  winner: number | null;
  /** Darts of the current volley that count. */
  used: number;
  /** Lives after the current volley. */
  after: number[];
}

/** Applies a volley to `lives`, stopping once a single player is left alive. */
function throwVolley(
  lives: number[],
  sectors: readonly number[],
  player: number,
  darts: readonly Dart[],
): { used: number; over: boolean } {
  const alone = () => lives.filter((l) => l > 0).length === 1;
  let used = 0;
  for (const dart of darts) {
    if (alone()) break;
    used++;
    const { sector, ring } = dartScore(dart);
    const owner = sector === null ? -1 : sectors.indexOf(sector);
    // The dead stay dead, and free sectors do nothing.
    if (owner < 0 || lives[owner] === 0) continue;
    const count = ring === "triple" ? 3 : ring === "double" ? 2 : 1;
    lives[owner] =
      owner === player
        ? Math.min(LIVES, lives[owner] + count)
        : Math.max(0, lives[owner] - count);
  }
  return { used, over: alone() };
}

function replay(sectors: readonly number[], { players, volleys, current }: Match): Replay {
  const lives = players.map(() => LIVES);
  let player = 0;
  for (const darts of volleys) {
    if (throwVolley(lives, sectors, player, darts).over) {
      // Only the thrower's opponents lose lives: the thrower is the survivor.
      return { lives, player, winner: player, used: 0, after: lives };
    }
    do player = (player + 1) % players.length;
    while (lives[player] === 0);
  }
  const after = [...lives];
  const { used } = throwVolley(after, sectors, player, current);
  return { lives, player, winner: null, used, after };
}

/** @param sectors the sector of each player, all different. */
export function killerRules(sectors: readonly number[]): Rules {
  return (match) => {
    const { players } = match;
    const { lives, player, winner, used, after } = replay(sectors, match);
    const over = after.filter((l) => l > 0).length === 1;
    const changes = players.flatMap((name, i) => {
      const change = after[i] - lives[i];
      if (change === 0) return [];
      return [`${name} ${change > 0 ? "+" : "−"}${Math.abs(change)}${after[i] ? "" : " (dead)"}`];
    });
    let message = [`your sector is ${sectors[player]}`, ...changes].join(" · ");
    if (over) message = `${changes.join(" · ")}. Validate to win`;
    if (winner !== null) message = `${players[winner]} wins!`;
    return {
      // Lives as they stand with the darts already placed.
      scores: after.map((l) => (l ? "♥".repeat(l) + "♡".repeat(LIVES - l) : "Dead")),
      details: sectors.map((sector) => `Sector ${sector}`),
      player,
      winner,
      closed: winner !== null || over,
      used,
      message,
    };
  };
}
