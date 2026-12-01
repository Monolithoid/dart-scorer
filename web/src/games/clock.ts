/**
 * Around the clock: hit 1 to 20 in order, then the bull. Hitting the number
 * just validated again in the same volley doubles it, or triples it: 4 then 4
 * validates up to 8, a third 4 up to 12. Double and triple rings count as
 * ordinary hits. A volley whose three darts all advance is followed by another
 * one from the same player. Players are ranked in the order they finish.
 */

import { dartScore, DARTS_PER_VOLLEY, type Dart, type Rules } from "./match";

const LAST_NUMBER = 20;
/** No double or triple goes further than this: 2 × 9 or 3 × 6. */
const MAX_JUMP = 18;

export interface ClockVolley {
  /** Highest number validated, 0 at the start. */
  done: number;
  /** Whether the bull was hit after the 20. */
  finished: boolean;
  /** Number of darts that count: those after the finish do not. */
  used: number;
  /** Whether the player throws again. */
  again: boolean;
  /** Number that can be doubled or tripled by the next dart, or null. */
  repeat: number | null;
}

/** Outcome of a volley for a player who had validated up to `done`. */
export function clockVolley(done: number, darts: readonly Dart[]): ClockVolley {
  let finished = false;
  let used = 0;
  let hits = 0;
  /** Last number validated in this volley, and how many darts it got. */
  let last: { sector: number; count: number } | null = null;

  for (const dart of darts) {
    if (finished) break;
    used++;
    const { sector, ring } = dartScore(dart);
    if (done === LAST_NUMBER) {
      if (ring !== "bull" && ring !== "outer-bull") continue;
      finished = true;
    } else if (sector === done + 1) {
      done = sector;
      last = { sector, count: 1 };
    } else if (last && sector === last.sector && sector * (last.count + 1) <= MAX_JUMP) {
      last.count++;
      done = sector * last.count;
    } else {
      // A miss: the last number can still be doubled by a later dart.
      continue;
    }
    hits++;
  }

  const repeat =
    last && !finished && last.sector * (last.count + 1) <= MAX_JUMP ? last.sector : null;
  return { done, finished, used, again: !finished && hits === DARTS_PER_VOLLEY, repeat };
}

export function ordinal(rank: number): string {
  return `${rank}${["st", "nd", "rd"][rank - 1] ?? "th"}`;
}

export const clockRules: Rules = ({ players, volleys, current }) => {
  const done = players.map(() => 0);
  /** Players who finished, first one first. */
  const ranking: number[] = [];
  // The game ends when one player is left, ranked last; alone, when finished.
  const isOver = (finishers: number) => finishers >= Math.max(1, players.length - 1);
  const ranked = () => [...ranking, ...players.keys()].filter((p, i, all) => all.indexOf(p) === i);

  let player = 0;
  for (const darts of volleys) {
    const volley = clockVolley(done[player], darts);
    done[player] = volley.done;
    if (volley.finished) ranking.push(player);
    if (isOver(ranking.length)) break;
    if (!volley.again) {
      do player = (player + 1) % players.length;
      while (ranking.includes(player));
    }
  }

  const winner = isOver(ranking.length) ? ranking[0] : null;
  if (winner !== null) player = winner;
  const volley = clockVolley(done[player], winner === null ? current : []);
  const after = [...done];
  after[player] = volley.done;

  const scores = players.map((_, i) => {
    const rank = ranking.indexOf(i) + 1;
    if (rank) return ordinal(rank);
    if (winner !== null) return ordinal(players.length);
    return after[i] === LAST_NUMBER ? "Bull" : String(after[i] + 1);
  });

  let message: string;
  if (winner !== null) {
    message = ranked()
      .map((p, i) => `${i + 1}. ${players[p]}`)
      .join(" · ");
  } else if (volley.finished) {
    message = `bull! Finishes ${ordinal(ranking.length + 1)}. Validate`;
  } else if (volley.again) {
    message = `all three! Validate and throw again`;
  } else {
    const next = volley.done === LAST_NUMBER ? "the bull" : String(volley.done + 1);
    const repeat = volley.repeat;
    // Offered only while a dart is left to throw.
    const orRepeat =
      repeat !== null && current.length < DARTS_PER_VOLLEY ? `, or ${repeat} again` : "";
    message = `hit ${next}${orRepeat}`;
  }

  return {
    scores,
    player,
    winner,
    closed: winner !== null || volley.finished,
    used: volley.used,
    message,
  };
};
