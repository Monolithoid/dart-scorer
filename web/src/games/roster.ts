/**
 * The players known to this browser, and who was last picked to play: alone
 * (`lineup`, in throwing order) or in the two teams. A name identifies a player.
 */

import { MAX_PLAYERS } from "./match";
import type { Team } from "./tug";

export const MAX_NAME_LENGTH = 20;
const KEY = "dart-scorer.roster.v1";

export interface Roster {
  players: string[];
  lineup: string[];
  teams: [string[], string[]];
}

export function emptyRoster(): Roster {
  return { players: [], lineup: [], teams: [[], []] };
}

/** The player of that name, whatever its case, or undefined. */
export function findPlayer({ players }: Roster, name: string): string | undefined {
  const wanted = name.trim().toLowerCase();
  return players.find((player) => player.toLowerCase() === wanted);
}

/** Adds a player, unless the name is empty or already known. */
export function addPlayer(roster: Roster, name: string): Roster {
  const added = name.trim().slice(0, MAX_NAME_LENGTH).trim();
  if (!added || findPlayer(roster, added)) return roster;
  return { ...roster, players: [...roster.players, added] };
}

export function removePlayer({ players, lineup, teams }: Roster, name: string): Roster {
  const others = (names: string[]) => names.filter((n) => n !== name);
  return {
    players: others(players),
    lineup: others(lineup),
    teams: [others(teams[0]), others(teams[1])],
  };
}

/** Picks a player, last to throw, or takes them out. A full lineup takes no more. */
export function toggleLineup(roster: Roster, name: string): Roster {
  const { lineup } = roster;
  if (lineup.includes(name)) return { ...roster, lineup: lineup.filter((n) => n !== name) };
  if (lineup.length >= MAX_PLAYERS) return roster;
  return { ...roster, lineup: [...lineup, name] };
}

/** Puts a player in a team, leaving the other one; takes them out if already in it. */
export function toggleTeam(roster: Roster, name: string, team: Team): Roster {
  const join = !roster.teams[team].includes(name);
  const members = (side: Team) => {
    const others = roster.teams[side].filter((n) => n !== name);
    return join && side === team ? [...others, name] : others;
  };
  return { ...roster, teams: [members(0), members(1)] };
}

/** The roster written in a saved text; whatever is unusable in it is left out. */
export function parseRoster(text: string | null): Roster {
  let saved: Partial<Roster> | null = null;
  try {
    saved = JSON.parse(text ?? "null") as Partial<Roster> | null;
  } catch {
    // Not JSON: start over.
  }
  const names = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((name) => typeof name === "string") : [];
  let roster = names(saved?.players).reduce(addPlayer, emptyRoster());
  for (const name of names(saved?.lineup)) {
    if (roster.players.includes(name) && !roster.lineup.includes(name)) {
      roster = toggleLineup(roster, name);
    }
  }
  for (const team of [0, 1] as const) {
    for (const name of names(saved?.teams?.[team])) {
      const free = !roster.teams[0].includes(name) && !roster.teams[1].includes(name);
      if (free && roster.players.includes(name)) roster = toggleTeam(roster, name, team);
    }
  }
  return roster;
}

export function loadRoster(): Roster {
  try {
    return parseRoster(localStorage.getItem(KEY));
  } catch {
    return emptyRoster();
  }
}

export function saveRoster(roster: Roster): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(roster));
  } catch {
    // Storage disabled: the players last until the page is closed.
  }
}
