/** The games on offer and what each needs to be set up. */

import { clockRules } from "./clock";
import { killerRules } from "./killer";
import type { Match, Rules } from "./match";
import { tugRules, type Team } from "./tug";
import { x01Rules } from "./x01";

export type SavedMatch = { match: Match } & (
  /** `played` keeps the setting of the volleys validated before it was changed. */
  | { game: "501"; doubleOut: boolean; played?: boolean[] }
  | { game: "clock" }
  /** `sectors` fills up during the draft, one player at a time. */
  | { game: "killer"; sectors: number[] }
  /** The players of the match are the two teams, listed here by member. */
  | { game: "tug"; teams: [string[], string[]]; first: Team }
);

/** Whether players are still being given their sector. */
export function isDrafting(
  saved: SavedMatch,
): saved is Extract<SavedMatch, { game: "killer" }> {
  return saved.game === "killer" && saved.sectors.length < saved.match.players.length;
}

/** The rules of a match whose setup is complete. */
export function rulesOf(saved: SavedMatch): Rules {
  switch (saved.game) {
    case "501":
      return x01Rules(saved.doubleOut, saved.played);
    case "killer":
      return killerRules(saved.sectors);
    case "clock":
      return clockRules;
    case "tug":
      return tugRules(saved.teams, saved.first);
  }
}
