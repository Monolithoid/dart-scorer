import { describe, expect, it } from "vitest";

import { LANDMARKS } from "./calibration";
import { homographyFrom, type Point } from "./homography";
import { boardToView, viewToBoard } from "./view";
import { viewpointOf } from "./viewpoint";

const WIDTH = 1920;
const HEIGHT = 1080;

/**
 * Calibration of a camera at `distance` mm from the bull, turned `degrees` to the
 * side and looking at the bull.
 */
function seenFrom(degrees: number, distance: number, focal: number) {
  const angle = (degrees * Math.PI) / 180;
  const project = ({ x, y }: Point): Point => {
    const depth = distance + x * Math.sin(angle);
    return {
      x: WIDTH / 2 + (focal * x * Math.cos(angle)) / depth,
      y: HEIGHT / 2 + (focal * y) / depth,
    };
  };
  const boards = LANDMARKS.map((l) => l.board);
  return homographyFrom(boards, boards.map(project));
}

describe("viewpointOf", () => {
  it.each([
    [30, 1200, 1400],
    [-45, 900, 1900],
  ])("finds a camera turned %d° at %d mm", (degrees, distance, focal) => {
    const found = viewpointOf(seenFrom(degrees, distance, focal), WIDTH, HEIGHT);
    const foot = viewToBoard(found);
    const angle = (degrees * Math.PI) / 180;

    expect(foot.x).toBeCloseTo(-distance * Math.sin(angle), 0);
    expect(foot.y).toBeCloseTo(0, 0);
    expect(found.height).toBeCloseTo(boardToView({ x: distance * Math.cos(angle), y: 0 }).x - 400, 0);
  });

  it("puts a front-on camera above the bull", () => {
    const found = viewpointOf(seenFrom(0, 1200, 1500), WIDTH, HEIGHT);

    expect(found.x).toBeCloseTo(400, 3);
    expect(found.y).toBeCloseTo(400, 3);
    expect(found.height).toBeGreaterThan(0);
  });
});
