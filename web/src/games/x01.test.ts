import { describe, expect, it } from "vitest";

import {
  addDart,
  canAddDart,
  canReopenVolley,
  dartScore,
  moveDart,
  newMatch,
  nextVolley,
  removeDart,
  reopenVolley,
  scoreLabel,
  type Dart,
  type Match,
} from "./match";
import { keepPlayed, playVolley, x01Rules } from "./x01";

/** A dart in the 20 or the 3, at the radius of a ring. */
function dart(sector: 20 | 3, radius: number): Dart {
  return { tip: { x: 0, y: sector === 20 ? -radius : radius } };
}
const T20 = dart(20, 103);
const S20 = dart(20, 130);
const D20 = dart(20, 166);
const S3 = dart(3, 130);
const T3 = dart(3, 103);
const BULL: Dart = { tip: { x: 0, y: 0 } };
const OUTER: Dart = { tip: { x: 0, y: -10 } };
const MISS: Dart = { tip: null };

const doubleOut = x01Rules(true);
const freeOut = x01Rules(false);

function play(match: Match, rules = doubleOut, ...volleys: Dart[][]): Match {
  return volleys.reduce(
    (m, darts) =>
      nextVolley(
        darts.reduce((n, d) => addDart(n, d, rules), m),
        rules,
      ),
    match,
  );
}

function enter(match: Match, ...darts: Dart[]): Match {
  return darts.reduce((m, d) => addDart(m, d, doubleOut), match);
}

describe("scoreLabel", () => {
  it("names every kind of score", () => {
    const labels = [S20, D20, T20, OUTER, BULL, MISS].map((d) => scoreLabel(dartScore(d)));
    expect(labels).toEqual(["20", "D20", "T20", "25", "Bull", "Miss"]);
  });
});

describe("playVolley", () => {
  it("subtracts the darts", () => {
    expect(playVolley(501, [T20, T20, T20], true)).toEqual({
      status: "open",
      remaining: 321,
      used: 3,
    });
  });

  it.each([
    ["a double", 40, [D20]],
    ["the bull", 50, [BULL]],
    ["several darts", 100, [T20, D20]],
  ])("wins on %s with double out", (_, before, darts) => {
    expect(playVolley(before, darts, true)).toMatchObject({ status: "won", remaining: 0 });
  });

  it.each([
    ["below zero", 30, [D20]],
    ["zero on a single", 20, [S20]],
    ["zero on a triple", 60, [T20]],
    ["zero on the outer bull", 25, [OUTER]],
    ["one left", 21, [S20]],
  ])("busts on %s with double out", (_, before, darts) => {
    expect(playVolley(before, darts, true)).toEqual({ status: "bust", remaining: before, used: 1 });
  });

  it("wins on any dart without double out", () => {
    expect(playVolley(20, [S20], false).status).toBe("won");
    expect(playVolley(60, [T20], false).status).toBe("won");
    expect(playVolley(21, [S20], false)).toMatchObject({ status: "open", remaining: 1 });
    expect(playVolley(19, [S20], false).status).toBe("bust");
  });

  it("cancels the whole volley on a bust and ignores later darts", () => {
    expect(playVolley(80, [S20, T20, S3], true)).toEqual({ status: "bust", remaining: 80, used: 2 });
  });
});

describe("501 match", () => {
  const match = newMatch(["Ann", "Bo"]);
  const max = [T20, T20, T20];

  it("gives the volleys in turn", () => {
    const situation = doubleOut(play(match, doubleOut, [T20], [S20], [S3]));
    expect(situation.scores).toEqual(["438", "481"]);
    expect(situation.player).toBe(1);
  });

  it("counts darts not entered as misses", () => {
    const situation = doubleOut(play(match, doubleOut, []));
    expect(situation).toMatchObject({ scores: ["501", "501"], player: 1 });
  });

  it("stops at three darts, and at a bust", () => {
    expect(canAddDart(enter(match, ...max), doubleOut)).toBe(false);
    const alone = play(newMatch(["Ann"]), doubleOut, max, max); // 141 left
    const bust = enter(alone, ...max);
    expect(doubleOut(bust)).toMatchObject({ closed: true, message: "Bust: back to 141" });
    expect(doubleOut(nextVolley(bust, doubleOut)).scores).toEqual(["141"]);
  });

  it("declares the winner once validated, then takes no more darts", () => {
    // 501 - 180 - 180 - 123 = 18, finished with two triple 3.
    const near = play(newMatch(["Ann"]), freeOut, max, max, [T20, T20, S3]);
    const finishing = [T3, T3].reduce((m, d) => addDart(m, d, freeOut), near);
    expect(freeOut(finishing)).toMatchObject({ winner: null, closed: true });

    const done = nextVolley(finishing, freeOut);
    expect(freeOut(done)).toMatchObject({ winner: 0, player: 0, scores: ["0"] });
    expect(canAddDart(done, freeOut)).toBe(false);
    expect(nextVolley(done, freeOut)).toBe(done);
    expect(freeOut(reopenVolley(done)).winner).toBeNull();
  });

  it("corrects and removes a dart of the current volley", () => {
    const entered = enter(match, S20, S3);
    expect(doubleOut(moveDart(entered, 0, T20)).message).toBe("438 left");
    expect(removeDart(entered, 0).current).toEqual([S3]);
  });

  it("reopens the previous volley, only when nothing is entered", () => {
    const played = play(match, doubleOut, [T20]);
    expect(canReopenVolley(match)).toBe(false);
    expect(canReopenVolley(enter(played, S3))).toBe(false);
    const reopened = reopenVolley(played);
    expect(reopened.current).toEqual([T20]);
    expect(doubleOut(reopened)).toMatchObject({ player: 0, scores: ["501", "501"] });
  });
});

describe("changing double out during a match", () => {
  // 501 − 180 − 180 leaves 141.
  const toOneFortyOne = [[T20, T20, T20], [T20, T20, T20]];

  it("leaves validated volleys as they were played", () => {
    // 141 − 60 − 60 − 20 leaves 1: a bust under double out only.
    const match = { players: ["Ann"], volleys: [...toOneFortyOne, [T20, T20, S20]], current: [] };
    expect(x01Rules(true)(match).scores).toEqual(["141"]);
    expect(x01Rules(false)(match).scores).toEqual(["1"]);
    expect(x01Rules(false, keepPlayed(true, [], 3))(match).scores).toEqual(["141"]);
  });

  it("applies to the current volley", () => {
    // 141 − 60 − 60 leaves 21; a single 20 leaves 1, a bust under double out.
    const match = { players: ["Ann"], volleys: toOneFortyOne, current: [T20, T20, S20] };
    expect(x01Rules(true)(match).message).toBe("Bust: back to 141");
    expect(x01Rules(false, keepPlayed(true, [], 2))(match).message).toBe("1 left");
  });
});

describe("keepPlayed", () => {
  it("records the old setting for volleys not recorded yet", () => {
    expect(keepPlayed(true, [], 2)).toEqual([true, true]);
    expect(keepPlayed(false, [true], 3)).toEqual([true, false, false]);
  });
});
