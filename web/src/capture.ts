/**
 * A capture: one camera frame, its rectified view and the calibration, in a
 * single file downloaded by the player. Used to develop dart detection.
 */

import { LANDMARKS } from "./calibration";
import type { SavedCalibration } from "./storage";
import { VIEW_SIZE, VIEW_SPAN_MM } from "./view";

/** Change it whenever the content of a capture changes meaning. */
export const CAPTURE_VERSION = 2;

export function captureRecord(
  time: Date,
  calibration: SavedCalibration,
  note: string,
  images: { camera: string; view: string },
) {
  return {
    version: CAPTURE_VERSION,
    time: time.toISOString(),
    /** Free text from the player, for example the true score. */
    note,
    view: { size: VIEW_SIZE, spanMm: VIEW_SPAN_MM },
    landmarks: LANDMARKS,
    calibration,
    /** PNG data URLs. */
    images,
  };
}

/** File name sorting in the order of the captures. */
export function captureFileName(time: Date): string {
  return `capture-${time.toISOString().replace(/[:.]/g, "-")}.json`;
}
