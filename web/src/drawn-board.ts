/** A drawing of the board, in view pixels, to play without a camera. */

import { RADIUS, SECTOR_DEGREES, SECTORS } from "./board";
import { boardToView, VIEW_SIZE } from "./view";

export function drawBoard(context: CanvasRenderingContext2D): void {
  const centre = boardToView({ x: 0, y: 0 });
  const toPixels = (mm: number) => boardToView({ x: mm, y: 0 }).x - centre.x;
  /** Angle of a clockwise angle from the top, as canvas arcs measure it. */
  const radians = (degrees: number) => ((degrees - 90) * Math.PI) / 180;
  const disc = (radius: number, colour: string) => {
    context.beginPath();
    context.arc(centre.x, centre.y, toPixels(radius), 0, 2 * Math.PI);
    context.fillStyle = colour;
    context.fill();
  };

  context.save();
  // Transparent around the board, over whatever the page shows.
  context.clearRect(0, 0, VIEW_SIZE, VIEW_SIZE);
  disc(RADIUS.doubleOuter + 28, "#111");

  SECTORS.forEach((sector, index) => {
    const from = radians((index - 0.5) * SECTOR_DEGREES);
    const to = radians((index + 0.5) * SECTOR_DEGREES);
    const dark = index % 2 === 0;
    const ring = (inner: number, outer: number, colour: string) => {
      context.beginPath();
      context.arc(centre.x, centre.y, toPixels(outer), from, to);
      context.arc(centre.x, centre.y, toPixels(inner), to, from, true);
      context.closePath();
      context.fillStyle = colour;
      context.fill();
      context.stroke();
    };
    const single = dark ? "#1b1b1b" : "#f1e3bd";
    const scoring = dark ? "#d7262e" : "#1f9254";
    context.strokeStyle = "#9e9e9e";
    ring(RADIUS.outerBull, RADIUS.tripleInner, single);
    ring(RADIUS.tripleInner, RADIUS.tripleOuter, scoring);
    ring(RADIUS.tripleOuter, RADIUS.doubleInner, single);
    ring(RADIUS.doubleInner, RADIUS.doubleOuter, scoring);

    const angle = radians(index * SECTOR_DEGREES);
    const radius = toPixels(RADIUS.doubleOuter + 15);
    context.fillStyle = "#fff";
    context.font = "bold 24px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(
      String(sector),
      centre.x + radius * Math.cos(angle),
      centre.y + radius * Math.sin(angle),
    );
  });

  disc(RADIUS.outerBull, "#1f9254");
  disc(RADIUS.bull, "#d7262e");
  context.restore();
}
