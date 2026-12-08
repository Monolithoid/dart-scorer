/**
 * Watches the successive images of the board and reports each dart that lands,
 * and the moment the darts have been taken away.
 */

import type { Point } from "../homography";
import { change, FAINT_THRESHOLD, largestShape, WATCHED_AREA, type Grey } from "./image";
import type { Viewpoint } from "../viewpoint";
import { findTip } from "./tip";

/** Successive images without movement before the board is looked at. */
const STILL_IMAGES = 5;
/** Changed pixels (mm²) from one image to the next that count as movement. */
const MOVEMENT = 40;
/** Smallest shape taken for a dart, in mm². */
const MIN_DART = 60;
/** A larger share of the board changing means a hand, or a moved camera. */
const MAX_CHANGE_SHARE = 0.1;
/** A larger shape, in mm², is no dart. */
const MAX_DART = 4000;
/** Share of a new shape looking like the empty board: something was taken away. */
const REMOVAL_SHARE = 0.6;

export type DetectorState =
  /** Nothing is watched until the board is said to be empty. */
  | "unset"
  /** No image of the empty board yet. */
  | "starting"
  | "moving"
  | "watching"
  /** Darts are still on the board after their volley was validated. */
  | "clearing"
  /** Too much of the board differs from what is expected. */
  | "blocked";

export type Detection = { type: "dart"; tip: Point } | { type: "cleared" };

export class Detector {
  state: DetectorState = "unset";
  /** The board without darts, and as it was when last looked at. */
  private empty: Grey | null = null;
  private reference: Grey | null = null;
  private previous: Grey | null = null;
  private still = 0;
  /** Whether the board differs from the empty one. */
  private occupied = false;
  /** Whether the next still image is to be taken as it is. */
  private adopting = false;

  /** Whether it waits for a still image because a dart was entered by hand. */
  get accepting(): boolean {
    return this.adopting;
  }

  /** Whether the board was last seen, or said to be, without any dart. */
  get seenEmpty(): boolean {
    if (this.state === "starting") return true;
    return this.empty !== null && !this.occupied && !this.adopting;
  }

  /** The board has no darts now: the next still image shows it empty. */
  start(): void {
    this.reset();
    this.state = "starting";
  }

  /**
   * Forgets everything. Only `start` resumes the watch: an image with darts
   * taken for the empty board would turn their removal into new darts.
   */
  reset(): void {
    this.state = "unset";
    this.empty = this.reference = this.previous = null;
    this.still = 0;
    this.occupied = false;
    this.adopting = false;
  }

  /**
   * A dart was entered by hand: whatever the next still image shows is known,
   * and not to be reported, nor confused with the next dart.
   */
  accept(): void {
    if (this.state !== "watching" && this.state !== "moving" && this.state !== "blocked") return;
    this.adopting = true;
    this.still = 0;
    this.state = "moving";
  }

  /** The volley is validated: nothing more to detect until the board is empty. */
  endVolley(): void {
    if (this.adopting) {
      // The dart entered last may be on the board: it has to be seen empty.
      this.adopting = false;
      this.occupied = true;
      this.still = 0;
    }
    if (this.occupied) this.state = "clearing";
  }

  /** The validated volley is reopened: its darts may be added to again. */
  resumeVolley(): void {
    if (this.state === "clearing") this.state = "watching";
  }

  /** @returns what this image reveals, if anything. */
  see(image: Grey, viewpoint: Viewpoint | null): Detection | null {
    if (this.state === "unset") return null;
    const moved = !this.previous || change(this.previous, image).area > MOVEMENT;
    this.previous = image;
    if (moved) {
      this.still = 0;
      if (this.state === "watching") this.state = "moving";
      return null;
    }
    if (++this.still !== STILL_IMAGES) return null;

    if (!this.empty) {
      this.empty = this.reference = image;
      this.state = "watching";
      return null;
    }
    if (change(this.empty, image).area < MIN_DART) {
      const wasOccupied = this.occupied;
      // Follows slow changes of the light.
      this.empty = this.reference = image;
      this.occupied = false;
      this.state = "watching";
      this.adopting = false;
      return wasOccupied ? { type: "cleared" } : null;
    }
    if (this.state === "clearing") return null;
    if (this.adopting) {
      // A hand or a person still in view is not to become the reference.
      const { mask, area } = change(this.reference!, image);
      if (area > MAX_CHANGE_SHARE * WATCHED_AREA || largestShape(mask).length > MAX_DART) {
        this.state = "blocked";
        return null;
      }
      this.adopting = false;
      this.reference = image;
      this.occupied = true;
      this.state = "watching";
      return null;
    }

    const before = this.reference!;
    const { mask, area } = change(before, image);
    if (area > MAX_CHANGE_SHARE * WATCHED_AREA) {
      this.state = "blocked";
      return null;
    }
    this.state = "watching";
    if (area < MIN_DART) return null;
    const shape = largestShape(mask);
    if (shape.length < MIN_DART) return null;
    if (shape.length > MAX_DART) {
      this.state = "blocked";
      return null;
    }

    const sinceEmpty = change(this.empty, image).mask;
    const restored = shape.filter((i) => !sinceEmpty[i]).length;
    this.reference = image;
    if (restored > REMOVAL_SHARE * shape.length) return null;
    this.occupied = true;
    const faint = change(before, image, FAINT_THRESHOLD).mask;
    return { type: "dart", tip: findTip(shape, viewpoint, faint) };
  }
}
