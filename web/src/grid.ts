/** Outline of the board drawn over the rectified view, to check the calibration. */

import { RADIUS, SECTOR_DEGREES, SECTORS } from "./board";
import type { Point } from "./homography";
import { boardToView } from "./view";

/** Straight segments making up each ring: enough to look round. */
const RING_STEPS = 180;

/**
 * @param project moves each point of the outline, in view pixels; straight lines
 *   must stay straight.
 */
export function drawGrid(
  context: CanvasRenderingContext2D,
  project: (point: Point) => Point = (point) => point,
): void {
  const at = (radius: number, degrees: number) => {
    const radians = (degrees * Math.PI) / 180;
    return project(
      boardToView({ x: radius * Math.sin(radians), y: -radius * Math.cos(radians) }),
    );
  };

  context.save();
  context.strokeStyle = "#00e5ff";
  context.lineWidth = 1;
  for (const radius of Object.values(RADIUS)) {
    context.beginPath();
    for (let step = 0; step <= RING_STEPS; step++) {
      const { x, y } = at(radius, (step * 360) / RING_STEPS);
      context.lineTo(x, y);
    }
    context.stroke();
  }

  context.fillStyle = "#00e5ff";
  context.font = "bold 20px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  SECTORS.forEach((sector, index) => {
    const wire = (index + 0.5) * SECTOR_DEGREES;
    const from = at(RADIUS.outerBull, wire);
    const to = at(RADIUS.doubleOuter, wire);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();

    const label = at(RADIUS.doubleOuter + 15, index * SECTOR_DEGREES);
    context.fillText(String(sector), label.x, label.y);
  });
  context.restore();
}

/** Rings around the calibration points, to show that they can be dragged. */
export function drawHandles(
  context: CanvasRenderingContext2D,
  handles: readonly Point[],
): void {
  context.save();
  context.strokeStyle = "#ffc93c";
  context.lineWidth = 3;
  for (const { x, y } of handles) {
    context.beginPath();
    context.arc(x, y, 12, 0, 2 * Math.PI);
    context.stroke();
  }
  context.restore();
}

/** The clicked darts, in view pixels: a line from each tip (dot) to its back. */
export function drawDarts(
  context: CanvasRenderingContext2D,
  darts: readonly { tip: Point; tail: Point }[],
): void {
  context.save();
  context.strokeStyle = context.fillStyle = "#ff2d95";
  context.lineWidth = 2;
  for (const { tip, tail } of darts) {
    context.beginPath();
    context.moveTo(tip.x, tip.y);
    context.lineTo(tail.x, tail.y);
    context.stroke();
    context.beginPath();
    context.arc(tip.x, tip.y, 4, 0, 2 * Math.PI);
    context.fill();
  }
  context.restore();
}
