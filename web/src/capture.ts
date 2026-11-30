/**
 * A capture: one camera frame, its rectified view and the calibration, in a
 * single file downloaded by the player. Used to develop dart detection.
 */

import { LANDMARKS } from "./calibration";
import { applyHomography, homographyFrom, type Point } from "./homography";
import type { DartClick, SavedCalibration } from "./storage";
import { boardToView, VIEW_SIZE, VIEW_SPAN_MM } from "./view";

/** Change it whenever the content of a capture changes meaning. */
export const CAPTURE_VERSION = 1;

/** The clicked darts moved from camera pixels to view pixels. */
export function dartsInView({ clicks, darts }: SavedCalibration): DartClick[] {
  const cameraToBoard = homographyFrom(
    clicks,
    LANDMARKS.map((l) => l.board),
  );
  const toView = (point: Point) => boardToView(applyHomography(cameraToBoard, point));
  return darts.map(({ tip, tail }) => ({ tip: toView(tip), tail: toView(tail) }));
}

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
    dartsInView: dartsInView(calibration),
    /** PNG data URLs. */
    images,
  };
}

/** File name sorting in the order of the captures. */
export function captureFileName(time: Date): string {
  return `capture-${time.toISOString().replace(/[:.]/g, "-")}.json`;
}
