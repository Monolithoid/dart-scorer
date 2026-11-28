import { describe, expect, it } from "vitest";

import { RADIUS, SECTORS, scoreAt, sectorAt } from "./board";

/** Point at a given radius and clockwise angle from the top. */
function polar(radius: number, degrees: number): [number, number] {
  const radians = (degrees * Math.PI) / 180;
  return [radius * Math.sin(radians), -radius * Math.cos(radians)];
}

describe("sectorAt", () => {
  it("places the cardinal sectors", () => {
    expect(sectorAt(0, -50)).toBe(20);
    expect(sectorAt(50, 0)).toBe(6);
    expect(sectorAt(0, 50)).toBe(3);
    expect(sectorAt(-50, 0)).toBe(11);
  });

  // Written out on purpose: an independent copy of the order on a real board.
  it.each([
    [0, 20], [18, 1], [36, 18], [54, 4], [72, 13],
    [90, 6], [108, 10], [126, 15], [144, 2], [162, 17],
    [180, 3], [198, 19], [216, 7], [234, 16], [252, 8],
    [270, 11], [288, 14], [306, 9], [324, 12], [342, 5],
    [359.99, 20],
  ])("finds at %f degrees sector %i", (degrees, sector) => {
    expect(sectorAt(...polar(130, degrees))).toBe(sector);
  });

  it.each(SECTORS.map((sector, index) => [sector, index]))(
    "covers sector %i up to its wires",
    (sector, index) => {
      for (const offset of [-8.99, 0, 8.99]) {
        expect(sectorAt(...polar(130, index * 18 + offset))).toBe(sector);
      }
    },
  );

  it("switches sector across a wire", () => {
    expect(sectorAt(...polar(130, 8.99))).toBe(20);
    expect(sectorAt(...polar(130, 9.01))).toBe(1);
    expect(sectorAt(...polar(130, -8.99))).toBe(20);
    expect(sectorAt(...polar(130, -9.01))).toBe(5);
  });
});

describe("scoreAt", () => {
  const e = 0.01;

  it.each([
    [0, "bull", 50],
    [RADIUS.bull, "bull", 50],
    [RADIUS.bull + e, "outer-bull", 25],
    [RADIUS.outerBull, "outer-bull", 25],
    [RADIUS.outerBull + e, "single", 20],
    [RADIUS.tripleInner - e, "single", 20],
    [RADIUS.tripleInner, "triple", 60],
    [RADIUS.tripleOuter, "triple", 60],
    [RADIUS.tripleOuter + e, "single", 20],
    [RADIUS.doubleInner - e, "single", 20],
    [RADIUS.doubleInner, "double", 40],
    [RADIUS.doubleOuter, "double", 40],
    [RADIUS.doubleOuter + e, "miss", 0],
  ])("radius %f on the 20 axis is %s", (radius, ring, points) => {
    expect(scoreAt(0, -radius)).toMatchObject({ ring, points });
  });

  it("multiplies the sector number", () => {
    expect(scoreAt(...polar(103, 126))).toEqual({ ring: "triple", sector: 15, points: 45 });
    expect(scoreAt(...polar(166, 180))).toEqual({ ring: "double", sector: 3, points: 6 });
  });

  it("gives no sector to the bull and to a miss", () => {
    expect(scoreAt(0, 0).sector).toBeNull();
    expect(scoreAt(0, -10).sector).toBeNull();
    expect(scoreAt(300, 0).sector).toBeNull();
  });

  it.each([
    [Number.NaN, 0],
    [0, Number.NaN],
    [Number.POSITIVE_INFINITY, 0],
  ])("rejects the position (%f, %f)", (x, y) => {
    expect(() => scoreAt(x, y)).toThrow(RangeError);
  });
});
