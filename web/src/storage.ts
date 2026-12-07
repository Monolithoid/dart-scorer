/** The calibration kept in the browser, so a reload does not lose it. */

import type { Point } from "./homography";
import { RIM_LENGTH } from "./realign";

const KEY = "dart-scorer.calibration.v1";

export interface SavedCalibration {
  /**
   * Camera and frame size the clicks refer to. The camera is its label: the
   * browser may give it another device id on each visit.
   */
  camera: string;
  width: number;
  height: number;
  clicks: Point[];
  /**
   * The clicks where the player calibrated: a board lost while moving the camera
   * is looked for there too.
   */
  home?: Point[];
  /**
   * The number ring as seen at calibration, to realign it later. Absent from a
   * calibration made before realignment existed.
   */
  rim?: number[];
}

export function saveCalibration(calibration: SavedCalibration): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(calibration));
  } catch {
    // Storage disabled: the calibration lasts until the page is closed.
  }
}

/** The saved calibration, if it was made with this camera and frame size. */
export function loadCalibration(
  camera: string,
  width: number,
  height: number,
): SavedCalibration | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as SavedCalibration | null;
    const matches =
      saved?.camera === camera && saved.width === width && saved.height === height;
    if (!matches || !Array.isArray(saved.clicks)) return null;
    const { clicks, home, rim } = saved;
    const usable =
      Array.isArray(rim) && rim.length === RIM_LENGTH && rim.every((v) => Number.isFinite(v));
    return {
      camera,
      width,
      height,
      clicks,
      ...(Array.isArray(home) && home.length === clicks.length ? { home } : {}),
      ...(usable ? { rim } : {}),
    };
  } catch {
    return null;
  }
}
