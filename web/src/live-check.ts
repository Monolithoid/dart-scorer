/** What the successive realignments of a live camera say about the calibration. */

import { MIN_FIT, type Realignment } from "./realign";

/** Successive checks that must agree before the calibration is said to be good. */
const CHECKS = 3;
/** Largest disagreement with the board of a calibration said to be good. */
const MAX_SHIFT_MM = 3;

export type LiveState =
  /** The calibration fits, and has for a while. */
  | "ok"
  | "checking"
  /** The calibration is to be replaced by the one just found. */
  | "moved"
  /** The board is found, but the calibration does not fit it well enough. */
  | "poor"
  /** The board is not where the calibration expects it. */
  | "lost";

export class LiveCheck {
  private fitting = 0;

  reset(): void {
    this.fitting = 0;
  }

  see(found: Realignment | null): LiveState {
    const fits =
      found !== null &&
      !found.better &&
      found.fitBefore >= MIN_FIT &&
      found.shiftMm <= MAX_SHIFT_MM;
    this.fitting = fits ? this.fitting + 1 : 0;
    if (!found) return "lost";
    if (found.better) return "moved";
    if (!fits) return "poor";
    return this.fitting >= CHECKS ? "ok" : "checking";
  }
}
