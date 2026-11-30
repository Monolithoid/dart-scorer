/** The calibration kept in the browser, so a reload does not lose it. */

import type { Point } from "./homography";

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
  /** Darts clicked on to show how they lean in this camera's image. */
  darts: DartClick[];
}

/** The two ends of a planted dart, in camera pixels. */
export interface DartClick {
  tip: Point;
  tail: Point;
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
    return { ...saved, darts: Array.isArray(saved.darts) ? saved.darts : [] };
  } catch {
    return null;
  }
}
