/** The games on offer and what each needs to be set up. */

import { killerRules } from "./killer";
import type { Match, Rules } from "./match";
import { x01Rules } from "./x01";

export type SavedMatch = { match: Match } & (
  | { game: "501"; doubleOut: boolean }
  /** `sectors` fills up during the draft, one player at a time. */
  | { game: "killer"; sectors: number[] }
);

/** Whether players are still being given their sector. */
export function isDrafting(
  saved: SavedMatch,
): saved is Extract<SavedMatch, { game: "killer" }> {
  return saved.game === "killer" && saved.sectors.length < saved.match.players.length;
}

/** The rules of a match whose setup is complete. */
export function rulesOf(saved: SavedMatch): Rules {
  return saved.game === "501" ? x01Rules(saved.doubleOut) : killerRules(saved.sectors);
}
