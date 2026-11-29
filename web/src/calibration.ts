/** Calibration: 4 clicks on known points of the board, in the camera image. */

import { RADIUS, SECTOR_DEGREES, SECTORS } from "./board";
import { homographyFrom, type Homography, type Point } from "./homography";

/**
 * The points to click, in order: where the wire between two sectors meets the
 * outer edge of the double ring. They go clockwise, a quarter turn apart.
 */
export const LANDMARKS = [
  landmark(20, 1),
  landmark(6, 10),
  landmark(3, 19),
  landmark(11, 14),
] as const;

export interface Landmark {
  label: string;
  /** Position on the board in millimetres. */
  board: Point;
}

function landmark(before: (typeof SECTORS)[number], after: (typeof SECTORS)[number]): Landmark {
  const radians = ((SECTORS.indexOf(before) + 0.5) * SECTOR_DEGREES * Math.PI) / 180;
  return {
    label: `${before} / ${after}`,
    board: {
      x: RADIUS.doubleOuter * Math.sin(radians),
      y: -RADIUS.doubleOuter * Math.cos(radians),
    },
  };
}

/**
 * Homography from board millimetres to camera pixels, given the clicked points
 * in the order of LANDMARKS. Throws if they cannot be a view of the board.
 */
export function calibrate(clicks: readonly Point[]): Homography {
  if (clicks.length !== LANDMARKS.length || !isClockwiseConvex(clicks)) {
    throw new RangeError("The points must go clockwise, in the order asked (the camera image must not be mirrored)");
  }
  return homographyFrom(
    LANDMARKS.map((l) => l.board),
    clicks,
  );
}

/** Whether the polygon is convex and clockwise on screen (y downwards). */
function isClockwiseConvex(points: readonly Point[]): boolean {
  return points.every((a, i) => {
    const b = points[(i + 1) % points.length];
    const c = points[(i + 2) % points.length];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0;
  });
}
