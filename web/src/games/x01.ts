/** Rules of 501: count down to exactly zero. */

import { dartScore, type Dart, type Rules } from "./match";

export const START_SCORE = 501;

export type VolleyStatus = "open" | "bust" | "won";

export interface VolleyResult {
  status: VolleyStatus;
  /** What the player has left after the volley: unchanged after a bust. */
  remaining: number;
  /** Number of darts that count: those after a bust or a win do not. */
  used: number;
}

/** Outcome of a volley for a player who had `before` left. */
export function playVolley(
  before: number,
  darts: readonly Dart[],
  doubleOut: boolean,
): VolleyResult {
  let remaining = before;
  for (const [index, dart] of darts.entries()) {
    const { points, ring } = dartScore(dart);
    remaining -= points;
    const used = index + 1;
    if (remaining === 0 && (!doubleOut || ring === "double" || ring === "bull")) {
      return { status: "won", remaining, used };
    }
    // Below zero, zero without a double, or 1 left that no double can finish.
    if (remaining < (doubleOut ? 2 : 1)) return { status: "bust", remaining: before, used };
  }
  return { status: "open", remaining, used: darts.length };
}

/** @param doubleOut whether the last dart must be a double or the bull. */
export function x01Rules(doubleOut: boolean): Rules {
  return ({ players, volleys, current }) => {
    const remaining = players.map(() => START_SCORE);
    let winner: number | null = null;
    for (const [index, darts] of volleys.entries()) {
      const player = index % players.length;
      const result = playVolley(remaining[player], darts, doubleOut);
      remaining[player] = result.remaining;
      if (result.status === "won") {
        winner = player;
        break;
      }
    }
    const player = winner ?? volleys.length % players.length;
    const volley = playVolley(remaining[player], current, doubleOut);
    const messages = {
      open: `${volley.remaining} left`,
      bust: `Bust: back to ${volley.remaining}`,
      won: "Checkout! Validate to win",
    };
    return {
      scores: remaining.map(String),
      player,
      winner,
      closed: volley.status !== "open",
      used: volley.used,
      message: winner === null ? messages[volley.status] : `${players[winner]} wins!`,
    };
  };
}
