/** Magnified view around the pointer, for precise clicks on a canvas. */

import type { Point } from "./homography";

const ZOOM = 4;
/** Distance of the loupe from the edges of the window, and its border, in pixels. */
const MARGIN = 16;
const BORDER = 3;

/** Position of a pointer event in the pixels of a canvas. */
export function canvasPoint(canvas: HTMLCanvasElement, event: PointerEvent): Point {
  const box = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - box.left) * canvas.width) / box.width,
    y: ((event.clientY - box.top) * canvas.height) / box.height,
  };
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where to put a loupe of side `side` in a window, off the area being aimed at:
 * beside it, otherwise below or above. A window with no room there gets it in the
 * bottom corner away from the pointer.
 */
export function loupePlace(
  area: Box,
  side: number,
  window: { width: number; height: number },
  pointerX: number,
): Point {
  const right = window.width - MARGIN - side;
  const bottom = window.height - MARGIN - side;
  if (area.right <= right) return { x: right, y: bottom };
  if (area.left >= MARGIN + side) return { x: MARGIN, y: bottom };
  const x = pointerX > window.width / 2 ? MARGIN : right;
  if (area.bottom <= bottom) return { x, y: bottom };
  if (area.top >= MARGIN + side) return { x, y: MARGIN };
  return { x, y: bottom };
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
  const place = loupePlace(
    source.getBoundingClientRect(),
    width + 2 * BORDER,
    { width: document.documentElement.clientWidth, height: window.innerHeight },
    event.clientX,
  );
  loupe.style.left = `${place.x}px`;
  loupe.style.top = `${place.y}px`;
  loupe.hidden = false;
}
