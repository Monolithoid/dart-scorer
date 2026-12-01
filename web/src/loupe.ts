/** Magnified view around the pointer, for precise clicks on a canvas. */

import type { Point } from "./homography";

const ZOOM = 4;

/** Position of a pointer event in the pixels of a canvas. */
export function canvasPoint(canvas: HTMLCanvasElement, event: PointerEvent): Point {
  const box = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - box.left) * canvas.width) / box.width,
    y: ((event.clientY - box.top) * canvas.height) / box.height,
  };
}

/** @param centre pixel of the source to magnify, by default the one under the pointer. */
export function showLoupe(
  loupe: HTMLCanvasElement,
  source: HTMLCanvasElement,
  event: PointerEvent,
  centre: Point = canvasPoint(source, event),
): void {
  const { x, y } = centre;
  const context = loupe.getContext("2d")!;
  const { width, height } = loupe;
  const sourceWidth = width / ZOOM;
  const sourceHeight = height / ZOOM;
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, width, height);
  context.drawImage(
    source,
    x - sourceWidth / 2,
    y - sourceHeight / 2,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height,
  );
  context.strokeStyle = "#ff2d95";
  context.beginPath();
  context.moveTo(width / 2, 0);
  context.lineTo(width / 2, height);
  context.moveTo(0, height / 2);
  context.lineTo(width, height / 2);
  context.stroke();
  // On the side away from the pointer, so that it never hides the target.
  loupe.classList.toggle("left", event.clientX > window.innerWidth / 2);
  loupe.hidden = false;
}
