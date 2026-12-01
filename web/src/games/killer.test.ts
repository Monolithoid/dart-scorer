import { describe, expect, it } from "vitest";

import { SECTORS, SECTOR_DEGREES } from "../board";
import { draftSector, killerRules, randomSector } from "./killer";
import { addDart, newMatch, nextVolley, reopenVolley, type Dart, type Match } from "./match";

const RADIUS = { single: 130, double: 166, triple: 103 };

function hit(sector: number, ring: keyof typeof RADIUS = "single"): Dart {
  const radians = (SECTORS.indexOf(sector as 20) * SECTOR_DEGREES * Math.PI) / 180;
  const radius = RADIUS[ring];
  return { tip: { x: radius * Math.sin(radians), y: -radius * Math.cos(radians) } };
}
const MISS: Dart = { tip: null };
const BULL: Dart = { tip: { x: 0, y: 0 } };

// Ann owns the 20, Bo the 6, Cy the 3.
const rules = killerRules([20, 6, 3]);
const start = newMatch(["Ann", "Bo", "Cy"]);

function enter(match: Match, ...darts: Dart[]): Match {
  return darts.reduce((m, d) => addDart(m, d, rules), match);
}

function play(match: Match, ...volleys: Dart[][]): Match {
  return volleys.reduce((m, darts) => nextVolley(enter(m, ...darts), rules), match);
}

const FULL = "♥♥♥";

describe("draft", () => {
  it("gives the sector hit, unless it is taken or no sector", () => {
    expect(draftSector([], hit(7, "triple"))).toBe(7);
    expect(draftSector([7], hit(7))).toBeNull();
    expect(draftSector([], BULL)).toBeNull();
    expect(draftSector([], MISS)).toBeNull();
  });

  it("picks only free sectors at random", () => {
    const taken = SECTORS.filter((s) => s !== 11 && s !== 5);
    expect(randomSector(taken, 0)).toBe(11);
    expect(randomSector(taken, 0.999)).toBe(5);
  });
});

describe("killer", () => {
  it.each([
    ["single", "♥♥♡"],
    ["double", "♥♡♡"],
    ["triple", "Dead"],
  ] as const)("takes lives from an opponent with a %s", (ring, lives) => {
    expect(rules(enter(start, hit(6, ring))).scores).toEqual([FULL, lives, FULL]);
  });

  it("gives lives on your own sector, never above three", () => {
    expect(rules(enter(start, hit(20, "triple"))).scores[0]).toBe(FULL);
    // Bo takes two lives from Ann, who then wins one back.
    const hurt = play(start, [], [hit(20, "double")], []);
    expect(rules(hurt).scores[0]).toBe("♥♡♡");
    expect(rules(enter(hurt, hit(20))).scores[0]).toBe("♥♥♡");
    expect(rules(enter(hurt, hit(20, "triple"))).scores[0]).toBe(FULL);
  });

  it("ignores free sectors, the bull and misses", () => {
    expect(rules(enter(start, hit(1, "triple"), BULL, MISS)).scores).toEqual([FULL, FULL, FULL]);
  });

  it("skips the dead, who cannot come back", () => {
    // Ann kills Bo: Cy plays next, then Ann again.
    const after = play(start, [hit(6, "triple")]);
    expect(rules(after).player).toBe(2);
    const later = play(after, [hit(6, "triple")]);
    expect(rules(later)).toMatchObject({ player: 0, scores: [FULL, "Dead", FULL] });
  });

  it("ends with the last player alive, once validated", () => {
    const finishing = enter(start, hit(6, "triple"), hit(3, "triple"), hit(1));
    expect(finishing.current).toHaveLength(2);
    expect(rules(finishing)).toMatchObject({ winner: null, closed: true });

    const done = nextVolley(finishing, rules);
    expect(rules(done)).toMatchObject({ winner: 0, player: 0 });
    expect(rules(reopenVolley(done)).winner).toBeNull();
  });

  it("recomputes after a correction of the previous volley", () => {
    const reopened = reopenVolley(play(start, [hit(6, "triple")]));
    expect(rules({ ...reopened, current: [hit(6)] }).scores[1]).toBe("♥♥♡");
  });

  it("says what the volley does", () => {
    expect(rules(enter(start, hit(6, "triple"))).message).toBe("your sector is 20 · Bo −3 (dead)");
  });
});
