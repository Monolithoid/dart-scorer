import { describe, expect, it } from "vitest";

import { parseMatch } from "./storage";

const match = {
  players: ["Ann"],
  volleys: [[{ tip: { x: 0, y: -103 } }, { tip: null }]],
  current: [],
};
const saved = { game: "501", doubleOut: true, match };

describe("parseMatch", () => {
  it("reads a saved match", () => {
    expect(parseMatch(JSON.stringify(saved))).toEqual(saved);
  });

  it("reads the settings volleys were played under", () => {
    const changed = { ...saved, played: [false] };
    expect(parseMatch(JSON.stringify(changed))).toEqual(changed);
  });

  it("reads a killer match being drafted", () => {
    const killer = { game: "killer", sectors: [5], match: { ...match, players: ["A", "B"] } };
    expect(parseMatch(JSON.stringify(killer))).toEqual(killer);
  });

  it("reads an around the clock match", () => {
    const clock = { game: "clock", match };
    expect(parseMatch(JSON.stringify(clock))).toEqual(clock);
  });

  const tug = {
    game: "tug",
    teams: [["A"], []],
    first: 1,
    match: { ...match, players: ["Team A", "Team B"] },
  };

  it("reads a tug of war match", () => {
    expect(parseMatch(JSON.stringify(tug))).toEqual(tug);
  });

  it.each([
    ["one team", JSON.stringify({ ...tug, teams: [["A"]] })],
    ["no starting team", JSON.stringify({ ...tug, first: 2 })],
    ["nothing", null],
    ["broken text", "{"],
    ["an unknown game", JSON.stringify({ ...saved, game: "cricket" })],
    ["a killer alone", JSON.stringify({ game: "killer", sectors: [], match })],
    [
      "a sector given twice",
      JSON.stringify({ game: "killer", sectors: [5, 5], match: { ...match, players: ["A", "B"] } }),
    ],
    ["no finish rule", JSON.stringify({ ...saved, doubleOut: undefined })],
    ["a played setting that is not one", JSON.stringify({ ...saved, played: [1] })],
    ["no match", JSON.stringify({ ...saved, match: undefined })],
    ["no players", JSON.stringify({ ...saved, match: { ...match, players: [] } })],
    ["a volley that is not one", JSON.stringify({ ...saved, match: { ...match, volleys: [5] } })],
    ["a null dart", JSON.stringify({ ...saved, match: { ...match, current: [null] } })],
    // NaN is written as null.
    [
      "a position without numbers",
      JSON.stringify({ ...saved, match: { ...match, current: [{ tip: { x: NaN, y: 0 } }] } }),
    ],
    [
      "four darts",
      JSON.stringify({ ...saved, match: { ...match, current: Array(4).fill({ tip: null }) } }),
    ],
  ])("refuses %s", (_, text) => {
    expect(parseMatch(text)).toBeNull();
  });
});
