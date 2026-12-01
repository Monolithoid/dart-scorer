/** Which end of the shape of a dart is its tip. */

import type { Point } from "../homography";
import { GREY_SIZE, SCALE } from "./image";

/** A planted dart clicked during calibration, in view pixels. */
export interface Lean {
  tip: Point;
  tail: Point;
}

/** Part of the length of a shape taken as one of its ends. */
const END = 0.25;
/** Below this cosine, a known direction says nothing about the two ends. */
const MIN_ALIGNMENT = 0.35;

/**
 * Tip of a dart in view pixels, from the grey pixels of its shape. It is an end
 * of the long axis of the shape. A dart leans away from its tip in a direction
 * that depends on where the camera is: the nearest calibration dart gives it.
 * Without one, the tip is the thinner end, the flight being wide.
 */
export function findTip(shape: readonly number[], leans: readonly Lean[]): Point {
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
  const lean = nearest(leans, { x: mean.x * SCALE, y: mean.y * SCALE });
  if (lean) {
    const x = lean.tail.x - lean.tip.x;
    const y = lean.tail.y - lean.tip.y;
    const alignment = (x * axis.x + y * axis.y) / (Math.hypot(x, y) || 1);
    // The dart goes from its tip in the direction of the lean.
    if (Math.abs(alignment) >= MIN_ALIGNMENT) tipIsLow = alignment > 0;
  }

  // The middle of the last 2 mm of that end, steadier than a single pixel.
  const extreme = placed.filter((p) => (tipIsLow ? p.along <= low + 2 : p.along >= high - 2));
  const tip = average(extreme);
  return { x: tip.x * SCALE, y: tip.y * SCALE };
}

function average(points: readonly Point[]): Point {
  const sum = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / points.length, y: sum.y / points.length };
}

function nearest(leans: readonly Lean[], point: Point): Lean | undefined {
  const distance = ({ tip }: Lean) => Math.hypot(tip.x - point.x, tip.y - point.y);
  return [...leans].sort((a, b) => distance(a) - distance(b))[0];
}
