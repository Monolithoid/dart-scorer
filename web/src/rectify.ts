/** Resampling of a camera frame into the rectified view. */

import { applyHomography, type Homography } from "./homography";
import { VIEW_SIZE, viewToBoard } from "./view";

/** The parts of ImageData that are used. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * For each view pixel, the camera position it comes from, as x, y pairs.
 * It only changes with the calibration, so it is computed once.
 */
export function samplingMap(boardToCamera: Homography): Float32Array {
  const map = new Float32Array(VIEW_SIZE * VIEW_SIZE * 2);
  let i = 0;
  for (let y = 0; y < VIEW_SIZE; y++) {
    for (let x = 0; x < VIEW_SIZE; x++) {
      // Pixel centres are at half-integer coordinates.
      const board = viewToBoard({ x: x + 0.5, y: y + 0.5 });
      const source = applyHomography(boardToCamera, board);
      // Behind the camera (w <= 0) the formula yields a mirrored position.
      const w = boardToCamera[6] * board.x + boardToCamera[7] * board.y + boardToCamera[8];
      map[i++] = w > 0 ? source.x : NaN;
      map[i++] = w > 0 ? source.y : NaN;
    }
  }
  return map;
}

/**
 * Bilinear resampling. View pixels falling outside the frame are transparent,
 * which tells them apart from the black sectors of the board.
 */
export function rectify(frame: Pixels, map: Float32Array, view: Pixels): void {
  const { data, width, height } = frame;
  for (let i = 0, out = 0; i < map.length; i += 2, out += 4) {
    const sx = map[i] - 0.5;
    const sy = map[i + 1] - 0.5;
    if (!(sx >= 0 && sy >= 0 && sx <= width - 1 && sy <= height - 1)) {
      view.data[out] = view.data[out + 1] = view.data[out + 2] = view.data[out + 3] = 0;
      continue;
    }
    view.data[out + 3] = 255;
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const fx = sx - x0;
    const fy = sy - y0;
    const top = (y0 * width + x0) * 4;
    const bottom = (Math.min(y0 + 1, height - 1) * width + x0) * 4;
    const right = x0 + 1 < width ? 4 : 0;
    for (let c = 0; c < 3; c++) {
      const a = data[top + c] * (1 - fx) + data[top + right + c] * fx;
      const b = data[bottom + c] * (1 - fx) + data[bottom + right + c] * fx;
      view.data[out + c] = a * (1 - fy) + b * fy;
    }
  }
}
