/** Outline of the board drawn over the rectified view, to check the calibration. */

import { RADIUS, SECTOR_DEGREES, SECTORS } from "./board";
import type { Point } from "./homography";
import { boardToView } from "./view";

export function drawGrid(context: CanvasRenderingContext2D): void {
  const centre = boardToView({ x: 0, y: 0 });
  const toPixels = (mm: number) => boardToView({ x: mm, y: 0 }).x - centre.x;
  const at = (radius: number, degrees: number) => {
    const radians = (degrees * Math.PI) / 180;
    return boardToView({ x: radius * Math.sin(radians), y: -radius * Math.cos(radians) });
  };

  context.save();
  context.strokeStyle = "#00e5ff";
  context.lineWidth = 1;
  for (const radius of Object.values(RADIUS)) {
    context.beginPath();
    context.arc(centre.x, centre.y, toPixels(radius), 0, 2 * Math.PI);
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
