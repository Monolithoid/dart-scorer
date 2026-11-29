import { describe, expect, it } from "vitest";

import { scoreAt } from "./board";
import { calibrate, LANDMARKS } from "./calibration";
import { applyHomography, homographyFrom, type Point } from "./homography";

/** A camera seeing the board from the side and below, rolled a little. */
const camera = [3.1, 0.4, 960, -0.2, 2.6, 540, 0.0009, -0.0006, 1];

function expectClose(actual: Point, expected: Point): void {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
}

describe("LANDMARKS", () => {
  it("are on the outer double edge, between the named sectors", () => {
    expect(LANDMARKS.map((l) => l.label)).toEqual(["20 / 1", "6 / 10", "3 / 19", "11 / 14"]);
    for (const { label, board } of LANDMARKS) {
      expect(Math.hypot(board.x, board.y)).toBeCloseTo(170, 9);
      const inside = (turn: number) => {
        const c = Math.cos(turn);
        const s = Math.sin(turn);
        return scoreAt(0.99 * (board.x * c - board.y * s), 0.99 * (board.x * s + board.y * c));
      };
      // A small turn either way (clockwise is positive with y down).
      expect(`${inside(-0.01).sector} / ${inside(0.01).sector}`).toBe(label);
    }
  });

  it("start just right of the top and go clockwise", () => {
    const [a, b, c, d] = LANDMARKS.map((l) => l.board);
    expect(a.x).toBeGreaterThan(0);
    expect(a.y).toBeLessThan(0);
    expect(b.x).toBeGreaterThan(0);
    expect(b.y).toBeGreaterThan(0);
    expect(c.x).toBeLessThan(0);
    expect(c.y).toBeGreaterThan(0);
    expect(d.x).toBeLessThan(0);
    expect(d.y).toBeLessThan(0);
  });
});

describe("calibrate", () => {
  const clicks = LANDMARKS.map((l) => applyHomography(camera, l.board));

  it("recovers the camera mapping over the whole board", () => {
    const h = calibrate(clicks);
    for (const point of [{ x: 0, y: 0 }, { x: -120, y: 80 }, { x: 40, y: -165 }]) {
      expectClose(applyHomography(h, point), applyHomography(camera, point));
    }
  });

  it.each([
    ["missing", clicks.slice(0, 3)],
    ["anticlockwise", [...clicks].reverse()],
    ["crossed", [clicks[0], clicks[2], clicks[1], clicks[3]]],
    ["repeated", [clicks[0], clicks[0], clicks[2], clicks[3]]],
  ])("rejects %s points", (_, points) => {
    expect(() => calibrate(points)).toThrow(RangeError);
  });
});

describe("homographyFrom", () => {
  it("rejects aligned points", () => {
    const line = [0, 1, 2, 3].map((x) => ({ x, y: x }));
    expect(() => homographyFrom(line, line)).toThrow(RangeError);
  });
});
