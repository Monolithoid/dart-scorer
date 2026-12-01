/**
 * Adjustment of a calibration on the rectified view: each of the 4 calibration
 * points is dragged from its place on the outline to where the board shows it.
 */

import { calibrate, LANDMARKS } from "./calibration";
import { applyHomography, homographyFrom, type Point } from "./homography";
import { boardToView, viewToBoard } from "./view";

/** Where the calibration points sit on the outline, in view pixels. */
export const HANDLES: readonly Point[] = LANDMARKS.map((l) => boardToView(l.board));

/**
 * The calibration clicks (camera pixels) once the point `index` is put at
 * `target`, a position in the view rectified with the current clicks. Throws if
 * the result cannot be a view of the board.
 */
export function moveLandmark(clicks: readonly Point[], index: number, target: Point): Point[] {
  const moved = applyHomography(calibrate(clicks), viewToBoard(target));
  const result = clicks.map((click, i) => (i === index ? moved : click));
  calibrate(result);
  return result;
}

/**
 * Where each point of the outline of the calibration `next` falls in the view
 * rectified with the calibration `current`.
 */
export function outlineProjection(
  current: readonly Point[],
  next: readonly Point[],
): (point: Point) => Point {
  const toCamera = calibrate(next);
  const toBoard = homographyFrom(
    current,
    LANDMARKS.map((l) => l.board),
  );
  return (point) =>
    boardToView(applyHomography(toBoard, applyHomography(toCamera, viewToBoard(point))));
}
