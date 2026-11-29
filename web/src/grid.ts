/** Outline of the board drawn over the rectified view, to check the calibration. */

import { RADIUS, SECTOR_DEGREES, SECTORS } from "./board";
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
