/**
 * Tug of war: two teams share the numbers 1 to 20, and the rope is the border
 * between them. One team holds the low numbers and pulls towards 20, the other
 * holds the high ones and pulls towards 1. Hitting the opponent's number next to
 * the rope takes it; the team that takes the last one wins.
 */

import { dartScore, type Dart, type Rules } from "./match";

/** Highest number held by the first team at the start: 1 to 10 against 11 to 20. */
export const START_ROPE = 10;
const LAST_NUMBER = 20;

/** 0 holds the numbers from 1 up to the rope, 1 those above it. */
export type Team = 0 | 1;

export const TEAM_NAMES = ["Team A", "Team B"] as const;

/** The number a team has to hit. */
export function target(rope: number, team: Team): number {
  return team === 0 ? rope + 1 : rope;
}

function isOver(rope: number): boolean {
  return rope === 0 || rope === LAST_NUMBER;
}

/**
 * Where a volley takes the rope. Only the number expected at that moment moves
 * it, whatever the ring: numbers in order move it several times.
 */
export function pull(
  rope: number,
  team: Team,
  darts: readonly Dart[],
): { rope: number; used: number } {
  let used = 0;
  for (const dart of darts) {
    if (isOver(rope)) break;
    used++;
    if (dartScore(dart).sector === target(rope, team)) rope += team === 0 ? 1 : -1;
  }
  return { rope, used };
}

/** The team of a volley: they take turns, `first` starting. */
export function teamOfVolley(volley: number, first: Team): Team {
  return ((first + volley) % 2) as Team;
}

/** Who throws a volley: the members of a team take turns. */
export function thrower(volley: number, members: readonly string[]): string | undefined {
  return members.length ? members[Math.floor(volley / 2) % members.length] : undefined;
}

function holds(rope: number, team: Team): string {
  const [from, to] = team === 0 ? [1, rope] : [rope + 1, LAST_NUMBER];
  if (from > to) return "Holds nothing";
  return from === to ? `Holds ${from}` : `Holds ${from}–${to}`;
}

/** The players of the match are the two teams. */
export function tugRules(teams: readonly [string[], string[]], first: Team): Rules {
  return ({ players, volleys, current }) => {
    let rope = START_ROPE;
    let winner: Team | null = null;
    for (const [index, darts] of volleys.entries()) {
      const team = teamOfVolley(index, first);
      rope = pull(rope, team, darts).rope;
      if (isOver(rope)) {
        winner = team;
        break;
      }
    }
    const player = winner ?? teamOfVolley(volleys.length, first);
    const after = winner === null ? pull(rope, player, current) : { rope, used: 0 };
    const over = isOver(after.rope);
    const moved = Math.abs(after.rope - rope);
    const name = thrower(volleys.length, teams[player]);

    const parts = [name ? `${name} throws` : "", `hit ${target(after.rope, player)}`];
    if (moved) parts.push(`rope moved ${moved}`);
    let message = parts.filter(Boolean).join(" · ");
    if (over) message = "last number taken! Validate to win";
    if (winner !== null) message = `${players[winner]} wins!`;

    return {
      scores: ([0, 1] as const).map((team) =>
        isOver(after.rope) ? "–" : `Hit ${target(after.rope, team)}`,
      ),
      details: ([0, 1] as const).map((team) =>
        [holds(after.rope, team), teams[team].join(", ")].filter(Boolean).join(" · "),
      ),
      rope: after.rope,
      player,
      winner,
      closed: winner !== null || over,
      used: after.used,
      message,
    };
  };
}
