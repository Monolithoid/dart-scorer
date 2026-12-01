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

  it.each([
    ["nothing", null],
    ["broken text", "{"],
    ["another game", JSON.stringify({ ...saved, game: "killer" })],
    ["no finish rule", JSON.stringify({ ...saved, doubleOut: undefined })],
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
