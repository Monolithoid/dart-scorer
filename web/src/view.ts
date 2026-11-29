/**
 * The rectified view: a square, front-on image of the board, with the bull at
 * its centre and the 20 at the top. Recorded data uses its pixel coordinates,
 * so changing these constants changes the data format. Coordinates are
 * continuous: pixel i spans [i, i + 1), so the bull is at (400, 400), the corner
 * shared by the four central pixels.
 */

import type { Point } from "./homography";

/** Side of the view in pixels. */
export const VIEW_SIZE = 800;

/** Side of the area shown by the view, in millimetres. */
export const VIEW_SPAN_MM = 400;

const PIXELS_PER_MM = VIEW_SIZE / VIEW_SPAN_MM;

/** View pixel to board millimetres (see board.ts for the axes). */
export function viewToBoard({ x, y }: Point): Point {
  return { x: (x - VIEW_SIZE / 2) / PIXELS_PER_MM, y: (y - VIEW_SIZE / 2) / PIXELS_PER_MM };
}

export function boardToView({ x, y }: Point): Point {
  return { x: x * PIXELS_PER_MM + VIEW_SIZE / 2, y: y * PIXELS_PER_MM + VIEW_SIZE / 2 };
}
