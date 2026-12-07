/** Which end of the shape of a dart is its tip. */

import type { Point } from "../homography";
import type { Viewpoint } from "../viewpoint";
import { GREY_SIZE, SCALE } from "./image";

/** Part of the length of a shape taken as one of its ends. */
const END = 0.25;
/** Below this cosine, a known direction says nothing about the two ends. */
const MIN_ALIGNMENT = 0.35;
/**
 * Tangent of the viewing angle (about 19°) below which a place is seen too
 * front-on: the way the dart is planted then counts more than the view.
 */
const MIN_SLANT = 0.35;
/** Half width, in mm, of the strip searched beyond the tip for faint parts. */
const STRIP = 5;
/** Longest interruption, in mm, between faint parts of a dart. */
const MAX_GAP = 25;
/** Longest distance, in mm, a tip is moved. */
const MAX_REACH = 75;
/** Faint pixels needed within 2 mm to count, so that noise is not followed. */
const MIN_CLUSTER = 4;

/**
 * Tip of a dart in view pixels, from the grey pixels of its shape. It is an end
 * of the long axis of the shape. In the view, a dart standing out of the board
 * seems to lean away from the point under the camera, so the tip is the end
 * towards that point. If the view does not tell, the tip is the thinner end, the
 * flight being wide. That end is then followed further through the `faint`
 * changes in line with it.
 */
export function findTip(
  shape: readonly number[],
  viewpoint: Viewpoint | null,
  faint?: Uint8Array,
): Point {
  const points = shape.map((i) => ({
    x: (i % GREY_SIZE) + 0.5,
    y: Math.floor(i / GREY_SIZE) + 0.5,
  }));
  const mean = average(points);
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const { x, y } of points) {
    xx += (x - mean.x) ** 2;
    yy += (y - mean.y) ** 2;
    xy += (x - mean.x) * (y - mean.y);
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const axis = { x: Math.cos(angle), y: Math.sin(angle) };

  const placed = points.map((p) => ({
    ...p,
    along: (p.x - mean.x) * axis.x + (p.y - mean.y) * axis.y,
    across: Math.abs((p.y - mean.y) * axis.x - (p.x - mean.x) * axis.y),
  }));
  let low = Infinity;
  let high = -Infinity;
  for (const { along } of placed) {
    low = Math.min(low, along);
    high = Math.max(high, along);
  }
  const length = high - low;
  const width = (from: number, to: number) => {
    const end = placed.filter((p) => p.along >= from && p.along <= to);
    return end.reduce((sum, p) => sum + p.across, 0) / Math.max(1, end.length);
  };

  let tipIsLow = width(low, low + END * length) <= width(high - END * length, high);
  if (viewpoint) {
    const x = mean.x * SCALE - viewpoint.x;
    const y = mean.y * SCALE - viewpoint.y;
    const distance = Math.hypot(x, y);
    const alignment = (x * axis.x + y * axis.y) / (distance || 1);
    if (distance >= MIN_SLANT * viewpoint.height && Math.abs(alignment) >= MIN_ALIGNMENT) {
      tipIsLow = alignment > 0;
    }
  }

  // The middle of the last 2 mm of that end, steadier than a single pixel.
  const extreme = placed.filter((p) => (tipIsLow ? p.along <= low + 2 : p.along >= high - 2));
  let tip = average(extreme);
  if (faint) tip = follow(faint, mean, tip);
  return { x: tip.x * SCALE, y: tip.y * SCALE };
}

/** The farthest faint part reached beyond `tip`, going away from `mean`. */
function follow(faint: Uint8Array, mean: Point, tip: Point): Point {
  const length = Math.hypot(tip.x - mean.x, tip.y - mean.y);
  if (length === 0) return tip;
  const ux = (tip.x - mean.x) / length;
  const uy = (tip.y - mean.y) / length;

  /** Distances beyond the tip of the faint pixels of the strip. */
  const found: number[] = [];
  for (let i = 0; i < faint.length; i++) {
    if (!faint[i]) continue;
    const x = (i % GREY_SIZE) + 0.5 - tip.x;
    const y = Math.floor(i / GREY_SIZE) + 0.5 - tip.y;
    const along = x * ux + y * uy;
    if (along > 0 && along <= MAX_REACH && Math.abs(y * ux - x * uy) <= STRIP) found.push(along);
  }
  found.sort((a, b) => a - b);

  let reach = 0;
  for (const along of found) {
    if (along - reach > MAX_GAP) break;
    if (found.filter((other) => Math.abs(other - along) <= 2).length >= MIN_CLUSTER) reach = along;
  }
  return { x: tip.x + ux * reach, y: tip.y + uy * reach };
}

function average(points: readonly Point[]): Point {
  const sum = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / points.length, y: sum.y / points.length };
}
