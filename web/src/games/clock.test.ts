import { describe, expect, it } from "vitest";

import { SECTORS, SECTOR_DEGREES } from "../board";
import { clockRules, clockVolley } from "./clock";
import { addDart, newMatch, nextVolley, reopenVolley, type Dart, type Match } from "./match";

const RADIUS = { single: 130, double: 166, triple: 103 };

function hit(sector: number, ring: keyof typeof RADIUS = "single"): Dart {
  const radians = (SECTORS.indexOf(sector as 20) * SECTOR_DEGREES * Math.PI) / 180;
  const radius = RADIUS[ring];
  return { tip: { x: radius * Math.sin(radians), y: -radius * Math.cos(radians) } };
}
const BULL: Dart = { tip: { x: 0, y: 0 } };
const OUTER: Dart = { tip: { x: 0, y: -10 } };
const MISS: Dart = { tip: null };

const volley = (done: number, ...numbers: number[]) =>
  clockVolley(
    done,
    numbers.map((n) => (n ? hit(n) : MISS)),
  );

describe("clockVolley", () => {
  it.each([
    [[4, 5, 6], 6, true],
    [[4, 4, 9], 9, true],
    [[4, 4, 4], 12, true],
    [[4, 5, 5], 10, true],
    [[4, 12, 5], 5, false],
  ])("from 3, %j validates up to %i", (darts, done, again) => {
    expect(volley(3, ...darts)).toMatchObject({ done, again });
  });

  it("keeps the double open after a miss", () => {
    expect(volley(3, 4, 0, 4)).toMatchObject({ done: 8, again: false });
    expect(volley(3, 4, 17, 4)).toMatchObject({ done: 8, again: false });
    expect(volley(3, 4, 4, 0)).toMatchObject({ done: 8, repeat: 4 });
  });

  it("only doubles the last number validated", () => {
    expect(volley(3, 4, 5, 4)).toMatchObject({ done: 5, again: false });
    expect(volley(3, 4, 4, 9).repeat).toBe(9);
  });

  it("doubles up to 9 and triples up to 6", () => {
    expect(volley(8, 9, 9)).toMatchObject({ done: 18, repeat: null });
    expect(volley(9, 10, 10)).toMatchObject({ done: 10, repeat: null });
    expect(volley(5, 6, 6, 6)).toMatchObject({ done: 18, again: true });
    expect(volley(6, 7, 7, 7)).toMatchObject({ done: 14, again: false });
    expect(volley(0, 1, 1, 1)).toMatchObject({ done: 3, again: true });
  });

  it("does not double a number of an earlier volley", () => {
    expect(volley(4, 4)).toMatchObject({ done: 4 });
  });

  it("counts the double and triple rings as single hits", () => {
    expect(clockVolley(3, [hit(4, "triple")])).toMatchObject({ done: 4 });
    expect(clockVolley(3, [hit(4, "double"), hit(5, "triple")])).toMatchObject({ done: 5 });
  });

  it("finishes on either bull, after the 20", () => {
    expect(clockVolley(19, [BULL])).toMatchObject({ done: 19, finished: false });
    expect(clockVolley(19, [hit(20), OUTER, MISS])).toMatchObject({ finished: true, used: 2 });
    expect(clockVolley(20, [hit(1), BULL])).toMatchObject({ finished: true, used: 2 });
  });
});

describe("around the clock", () => {
  const start = newMatch(["Ann", "Bo", "Cy"]);
  const enter = (match: Match, ...darts: Dart[]) =>
    darts.reduce((m, d) => addDart(m, d, clockRules), match);
  const play = (match: Match, ...volleys: Dart[][]) =>
    volleys.reduce((m, darts) => nextVolley(enter(m, ...darts), clockRules), match);
  /** Three volleys taking one player from nothing to the bull. */
  const perfect = [
    [hit(1), hit(2), hit(3)],
    [hit(4), hit(4), hit(9)],
    [hit(10), hit(11), hit(12)],
    [hit(13), hit(14), hit(15)],
    [hit(16), hit(17), hit(18)],
    [hit(19), hit(20), BULL],
  ];

  it("gives another volley after three good darts", () => {
    const after = play(start, perfect[0]);
    expect(clockRules(after)).toMatchObject({ player: 0, scores: ["4", "1", "1"] });
    expect(clockRules(play(after, [MISS])).player).toBe(1);
  });

  it("says which numbers are expected", () => {
    expect(clockRules(enter(start, hit(1))).message).toBe("hit 2, or 1 again");
    expect(clockRules(enter(start, MISS)).message).toBe("hit 1");
  });

  it("lets the first player finish at once, then plays on for the ranking", () => {
    const first = play(start, ...perfect);
    expect(clockRules(first)).toMatchObject({
      winner: null,
      player: 1,
      scores: ["1st", "1", "1"],
    });
    // Ann is skipped from now on.
    expect(clockRules(play(first, [], [])).player).toBe(1);

    const done = play(first, ...perfect);
    expect(clockRules(done)).toMatchObject({
      winner: 0,
      scores: ["1st", "2nd", "3rd"],
      message: "1. Ann · 2. Bo · 3. Cy",
    });
    expect(clockRules(reopenVolley(done)).winner).toBeNull();
  });

  it("ranks a later finisher before those still playing", () => {
    const done = play(start, [MISS], ...perfect, [MISS], ...perfect);
    expect(clockRules(done)).toMatchObject({ winner: 1, scores: ["2nd", "1st", "3rd"] });
  });

  it("ends a solo game at the bull", () => {
    const alone = play(newMatch(["Ann"]), ...perfect);
    expect(clockRules(alone)).toMatchObject({ winner: 0, scores: ["1st"] });
  });
});
