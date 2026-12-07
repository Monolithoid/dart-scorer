/**
 * Where the camera is relative to the board, from the calibration alone. A
 * pinhole camera with square pixels, aimed at the centre of its image, is
 * assumed: good enough to tell which way darts seem to lean.
 */

import type { Homography } from "./homography";
import { boardToView } from "./view";

export interface Viewpoint {
  /** The point of the board plane right under the camera, in view pixels. */
  x: number;
  y: number;
  /** Distance of the camera from the board plane, in view pixels. */
  height: number;
}

/**
 * Focal lengths taken as possible, in longest sides of the frame; the usual one
 * serves when the view is too front-on for the calibration to tell.
 */
const MIN_FOCAL = 0.4;
const MAX_FOCAL = 3;
const USUAL_FOCAL = 0.9;

export function viewpointOf(boardToCamera: Homography, width: number, height: number): Viewpoint {
  const [a, b, c, d, e, f, g, h, i] = boardToCamera;
  // Columns of the homography, in pixels from the centre of the image.
  const [h1, h2, h3] = [
    [a - (width / 2) * g, d - (height / 2) * g, g],
    [b - (width / 2) * h, e - (height / 2) * h, h],
    [c - (width / 2) * i, f - (height / 2) * i, i],
  ];

  // The two axes of the board are at right angles and of the same scale: two
  // equations p·u + q = 0 in u = 1 / focal².
  const equations = [
    [h1[0] * h2[0] + h1[1] * h2[1], h1[2] * h2[2]],
    [h1[0] ** 2 + h1[1] ** 2 - h2[0] ** 2 - h2[1] ** 2, h1[2] ** 2 - h2[2] ** 2],
  ];
  const u =
    -equations.reduce((sum, [p, q]) => sum + p * q, 0) /
    equations.reduce((sum, [p]) => sum + p * p, 0);
  const side = Math.max(width, height);
  const found = 1 / Math.sqrt(u);
  const focal =
    found >= MIN_FOCAL * side && found <= MAX_FOCAL * side ? found : USUAL_FOCAL * side;

  const ray = ([x, y, z]: number[]) => [x / focal, y / focal, z];
  const [r1, r2, t] = [ray(h1), ray(h2), ray(h3)];
  // Scale of the homography, signed so that the board is in front of the camera.
  const scale = (Math.sign(t[2]) * 2) / (Math.hypot(...r1) + Math.hypot(...r2));
  for (const vector of [r1, r2, t]) vector.forEach((value, k) => (vector[k] = value * scale));
  const r3 = [
    r1[1] * r2[2] - r1[2] * r2[1],
    r1[2] * r2[0] - r1[0] * r2[2],
    r1[0] * r2[1] - r1[1] * r2[0],
  ];
  const along = (axis: number[]) => -(axis[0] * t[0] + axis[1] * t[1] + axis[2] * t[2]);

  const foot = boardToView({ x: along(r1), y: along(r2) });
  const pixelsPerMm = boardToView({ x: 1, y: 0 }).x - boardToView({ x: 0, y: 0 }).x;
  return { ...foot, height: Math.abs(along(r3)) * pixelsPerMm };
}
