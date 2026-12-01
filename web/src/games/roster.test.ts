import { describe, expect, it } from "vitest";
import { MAX_PLAYERS } from "./match";
import {
  addPlayer,
  emptyRoster,
  parseRoster,
  removePlayer,
  toggleLineup,
  toggleTeam,
} from "./roster";

const roster = (...names: string[]) => names.reduce(addPlayer, emptyRoster());

describe("addPlayer", () => {
  it("trims names and keeps them in order", () => {
    expect(roster(" Ann ", "Bob").players).toEqual(["Ann", "Bob"]);
  });

  it("refuses empty names and names already known, whatever the case", () => {
    expect(roster("Ann", "  ", "ann", " ANN").players).toEqual(["Ann"]);
  });

  it("cuts long names", () => {
    expect(roster("x".repeat(30)).players).toEqual(["x".repeat(20)]);
  });
});

describe("toggleLineup", () => {
  it("keeps the order of picking", () => {
    const picked = ["Bob", "Ann"].reduce(toggleLineup, roster("Ann", "Bob"));
    expect(picked.lineup).toEqual(["Bob", "Ann"]);
    expect(toggleLineup(picked, "Bob").lineup).toEqual(["Ann"]);
  });

  it("takes no more players than a match", () => {
    const names = Array.from({ length: MAX_PLAYERS + 1 }, (_, i) => `P${i}`);
    expect(names.reduce(toggleLineup, roster(...names)).lineup).toHaveLength(MAX_PLAYERS);
  });
});

describe("toggleTeam", () => {
  it("moves a player from one team to the other, and out", () => {
    let teams = toggleTeam(roster("Ann"), "Ann", 0);
    expect(teams.teams).toEqual([["Ann"], []]);
    teams = toggleTeam(teams, "Ann", 1);
    expect(teams.teams).toEqual([[], ["Ann"]]);
    expect(toggleTeam(teams, "Ann", 1).teams).toEqual([[], []]);
  });
});

describe("removePlayer", () => {
  it("also takes the player out of the lineup and the teams", () => {
    const picked = toggleTeam(toggleLineup(roster("Ann", "Bob"), "Ann"), "Ann", 1);
    expect(removePlayer(picked, "Ann")).toEqual(roster("Bob"));
  });
});

describe("parseRoster", () => {
  it("reads a saved roster", () => {
    const saved = toggleTeam(toggleLineup(roster("Ann", "Bob"), "Bob"), "Ann", 0);
    expect(parseRoster(JSON.stringify(saved))).toEqual(saved);
  });

  it("starts empty from nothing or nonsense", () => {
    for (const text of [null, "", "nonsense", "null", "4", '{"players":"Ann"}']) {
      expect(parseRoster(text)).toEqual(emptyRoster());
    }
  });

  it("leaves out unknown, repeated and misplaced names", () => {
    const text = JSON.stringify({
      players: ["Ann", 3, "ann"],
      lineup: ["Ann", "Ann", "Zed"],
      teams: [["Ann"], ["Ann", "Zed"]],
    });
    expect(parseRoster(text)).toEqual({
      players: ["Ann"],
      lineup: ["Ann"],
      teams: [["Ann"], []],
    });
  });
});
