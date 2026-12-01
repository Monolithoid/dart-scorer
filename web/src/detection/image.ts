/**
 * Image differences on the rectified view, reduced to one grey pixel per
 * millimetre of board.
 */

import type { Pixels } from "../rectify";
import { VIEW_SIZE, VIEW_SPAN_MM } from "../view";

/** Side of a grey image, and view pixels per grey pixel. */
export const GREY_SIZE = VIEW_SPAN_MM;
export const SCALE = VIEW_SIZE / GREY_SIZE;

/** Grey level difference above which a pixel has changed. */
const THRESHOLD = 28;
/**
 * Lower difference, too noisy to find a dart, used to follow one already found:
 * on the black sectors the end near the tip barely stands out.
 */
export const FAINT_THRESHOLD = 14;
/** Only what happens this close to the centre is watched, in grey pixels. */
const WATCHED_RADIUS = 195;

export type Grey = Uint8Array;

export function toGrey({ data, width }: Pixels): Grey {
  const grey = new Uint8Array(GREY_SIZE * GREY_SIZE);
  for (let y = 0; y < GREY_SIZE; y++) {
    for (let x = 0; x < GREY_SIZE; x++) {
      let sum = 0;
      for (let dy = 0; dy < SCALE; dy++) {
        for (let dx = 0; dx < SCALE; dx++) {
          const i = ((y * SCALE + dy) * width + x * SCALE + dx) * 4;
          sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        }
      }
      grey[y * GREY_SIZE + x] = sum / (SCALE * SCALE);
    }
  }
  return grey;
}

const watched: number[] = [];
for (let y = 0; y < GREY_SIZE; y++) {
  for (let x = 0; x < GREY_SIZE; x++) {
    if (Math.hypot(x + 0.5 - GREY_SIZE / 2, y + 0.5 - GREY_SIZE / 2) <= WATCHED_RADIUS) {
      watched.push(y * GREY_SIZE + x);
    }
  }
}
export const WATCHED_AREA = watched.length;

/** Change of the overall lighting between two images: their median difference. */
function lightingShift(before: Grey, after: Grey): number {
  const samples: number[] = [];
  for (let i = 0; i < watched.length; i += 37) {
    samples.push(after[watched[i]] - before[watched[i]]);
  }
  return samples.sort((a, b) => a - b)[samples.length >> 1];
}

export interface Change {
  /** 1 where the pixel changed. */
  mask: Uint8Array;
  /** Number of changed pixels. */
  area: number;
  shift: number;
}

/** What changed between two images, lighting and isolated pixels aside. */
export function change(before: Grey, after: Grey, threshold = THRESHOLD): Change {
  const shift = lightingShift(before, after);
  const raw = new Uint8Array(before.length);
  for (const i of watched) {
    if (Math.abs(after[i] - before[i] - shift) > threshold) raw[i] = 1;
  }
  const mask = new Uint8Array(before.length);
  let area = 0;
  for (const i of watched) {
    if (!raw[i]) continue;
    let neighbours = 0;
    for (const d of [-1, 1, -GREY_SIZE, GREY_SIZE]) neighbours += raw[i + d] ?? 0;
    if (neighbours >= 2) {
      mask[i] = 1;
      area++;
    }
  }
  return { mask, area, shift };
}

/** Gap, in pixels, bridged between two parts of the same shape. */
const GAP = 3;

/** Indices of the pixels of the largest connected shape of a mask. */
export function largestShape(mask: Uint8Array): number[] {
  const seen = new Uint8Array(mask.length);
  let largest: number[] = [];
  for (const start of watched) {
    if (!mask[start] || seen[start]) continue;
    const shape = [start];
    seen[start] = 1;
    // The array grows while it is walked: a breadth-first search.
    for (let n = 0; n < shape.length; n++) {
      const x = shape[n] % GREY_SIZE;
      const y = Math.floor(shape[n] / GREY_SIZE);
      for (let ny = Math.max(0, y - GAP); ny <= Math.min(GREY_SIZE - 1, y + GAP); ny++) {
        for (let nx = Math.max(0, x - GAP); nx <= Math.min(GREY_SIZE - 1, x + GAP); nx++) {
          const j = ny * GREY_SIZE + nx;
          if (mask[j] && !seen[j]) {
            seen[j] = 1;
            shape.push(j);
          }
        }
      }
    }
    if (shape.length > largest.length) largest = shape;
  }
  return largest;
}
