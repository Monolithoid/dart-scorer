import { describe, expect, it } from "vitest";

import { SECTORS, SECTOR_DEGREES } from "../board";
import { addDart, newMatch, nextVolley, reopenVolley, type Dart, type Match } from "./match";
import { pull, teamOfVolley, thrower, tugRules } from "./tug";

const RADIUS = { single: 130, double: 166, triple: 103 };

function hit(sector: number, ring: keyof typeof RADIUS = "single"): Dart {
  const radians = (SECTORS.indexOf(sector as 20) * SECTOR_DEGREES * Math.PI) / 180;
  const radius = RADIUS[ring];
  return { tip: { x: radius * Math.sin(radians), y: -radius * Math.cos(radians) } };
}
const BULL: Dart = { tip: { x: 0, y: 0 } };
const MISS: Dart = { tip: null };

const rules = tugRules([["Ann", "Cy"], ["Bo"]], 0);
const start = newMatch(["Team A", "Team B"]);

function enter(match: Match, ...darts: Dart[]): Match {
  return darts.reduce((m, d) => addDart(m, d, rules), match);
}

function play(match: Match, ...volleys: Dart[][]): Match {
  return volleys.reduce((m, darts) => nextVolley(enter(m, ...darts), rules), match);
}

describe("pull", () => {
  it("moves three numbers hit in order, each team its way", () => {
    expect(pull(10, 0, [hit(11), hit(12), hit(13)])).toEqual({ rope: 13, used: 3 });
    expect(pull(10, 1, [hit(10), hit(9), hit(8)])).toEqual({ rope: 7, used: 3 });
  });

  it("counts a double or a triple as the number", () => {
    expect(pull(10, 0, [hit(11, "triple"), hit(12, "double")]).rope).toBe(12);
  });

  it("only takes the number expected at that moment", () => {
    expect(pull(10, 0, [hit(12), hit(11), hit(13)]).rope).toBe(11);
    expect(pull(10, 0, [hit(10), BULL, MISS]).rope).toBe(10);
    expect(pull(10, 0, [hit(1), hit(11), hit(12)]).rope).toBe(12);
  });
});

describe("turns", () => {
  it("alternates the teams, from the one that starts", () => {
    expect([0, 1, 2].map((v) => teamOfVolley(v, 1))).toEqual([1, 0, 1]);
  });

  it("rotates the members within each team, even unequal ones", () => {
    const a = ["Ann", "Cy", "Di"];
    expect([0, 2, 4, 6].map((v) => thrower(v, a))).toEqual(["Ann", "Cy", "Di", "Ann"]);
    expect([1, 3].map((v) => thrower(v, ["Bo"]))).toEqual(["Bo", "Bo"]);
    expect(thrower(0, [])).toBeUndefined();
  });
});

describe("tug of war", () => {
  it("starts even", () => {
    expect(rules(start)).toMatchObject({
      rope: 10,
      scores: ["Hit 11", "Hit 10"],
      details: ["Holds 1–10 · Ann, Cy", "Holds 11–20 · Bo"],
      player: 0,
      message: "Ann throws · hit 11",
    });
  });

  it("lets a team push the other back", () => {
    const after = play(start, [hit(11), hit(12)], [hit(12)]);
    expect(rules(after)).toMatchObject({ rope: 11, player: 0, message: "Cy throws · hit 12" });
  });

  /** Team A takes 11 to 19 in three volleys while team B misses. */
  const nearEnd = play(
    start,
    [hit(11), hit(12), hit(13)],
    [],
    [hit(14), hit(15), hit(16)],
    [],
    [hit(17), hit(18), hit(19)],
    [],
  );

  it("is won by taking the last number, once validated", () => {
    const finishing = enter(nearEnd, hit(20), hit(20));
    expect(finishing.current).toHaveLength(1);
    expect(rules(finishing)).toMatchObject({ rope: 20, winner: null, closed: true });

    const done = nextVolley(finishing, rules);
    expect(rules(done)).toMatchObject({ rope: 20, winner: 0, player: 0 });
    expect(rules(done).message).toBe("Team A wins!");
    expect(rules(reopenVolley(done)).winner).toBeNull();
  });

  it("can be won by the other team down to 1", () => {
    const down = tugRules([[], []], 1);
    const volleys = [
      [hit(10), hit(9), hit(8)],
      [],
      [hit(7), hit(6), hit(5)],
      [],
      [hit(4), hit(3), hit(2)],
      [],
      [hit(1)],
    ];
    expect(down({ ...start, volleys })).toMatchObject({ rope: 0, winner: 1 });
  });
});
