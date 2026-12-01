import { describe, expect, it } from "vitest";

import { HANDLES, moveLandmark, outlineProjection } from "./adjust";
import { calibrate } from "./calibration";
import { applyHomography, type Point } from "./homography";
import { viewToBoard } from "./view";

/** A camera seeing the board from the side and below, rolled a little. */
const camera = [3.1, 0.4, 960, -0.2, 2.6, 540, 0.0009, -0.0006, 1];
const clicks = HANDLES.map((h) => applyHomography(camera, viewToBoard(h)));

function expectClose(actual: Point, expected: Point): void {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
}

describe("moveLandmark", () => {
  const target = { x: HANDLES[1].x + 6, y: HANDLES[1].y - 4 };

  it("leaves the clicks unchanged for a point put back on its handle", () => {
    moveLandmark(clicks, 2, HANDLES[2]).forEach((click, i) => expectClose(click, clicks[i]));
  });

  it("moves one click to the camera position shown at the target", () => {
    const moved = moveLandmark(clicks, 1, target);
    expectClose(moved[1], applyHomography(calibrate(clicks), viewToBoard(target)));
    for (const i of [0, 2, 3]) expect(moved[i]).toEqual(clicks[i]);
  });

  it("refuses a point dragged across the board", () => {
    expect(() => moveLandmark(clicks, 0, HANDLES[2])).toThrow(RangeError);
  });

  it("draws the new outline through the target and the other handles", () => {
    const project = outlineProjection(clicks, moveLandmark(clicks, 1, target));
    HANDLES.forEach((handle, i) => expectClose(project(handle), i === 1 ? target : handle));
  });
});
