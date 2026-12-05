/**
 * Records each validated volley on the server, with what the camera showed, as
 * future training and test data.
 */

import type { Dart } from "./games/match";
import type { Point } from "./homography";
import type { DartClick, SavedCalibration } from "./storage";
import { VIEW_SIZE, VIEW_SPAN_MM } from "./view";

/**
 * Who put a dart where it is. "llm-zone" is the middle of the zone the vision
 * model read, for want of a usable tip: it is not where the dart is.
 */
export type Origin = "hand" | "detected" | "llm" | "llm-zone";

export interface RecordedDart {
  tip: Point | null;
  origin: Origin;
}

/** What the camera showed at one moment, and how the view was made from it. */
export interface Shot {
  time: string;
  /** JPEG images in base64. */
  camera: string;
  view: string;
  calibration: SavedCalibration;
  /** From board millimetres to camera pixels. */
  boardToCamera: number[];
  dartsInView: DartClick[];
  /** State of the auto detection; "off" without it. */
  detection?: string;
}

/** How a dart of a guided volley was signalled. */
export type Signal = "detected" | "hand" | "miss";

/** A dart of a guided volley, with what the camera showed when it was entered. */
export interface Throw {
  signal: Signal;
  shot: Shot | null;
}

export type Send = (path: string, body: unknown) => Promise<unknown>;

/** The record of a validated volley, if it has one. */
type Past = { id: string; darts: RecordedDart[] } | null;

const sameTip = (a: Point | null, b: Point | null) => a?.x === b?.x && a?.y === b?.y;

function sameDarts(a: readonly Dart[], b: readonly Dart[]): boolean {
  return a.length === b.length && a.every((dart, i) => sameTip(dart.tip, b[i].tip));
}

/** Each dart with who put it where it is. */
function withOrigins(darts: readonly Dart[], proposed: readonly RecordedDart[]): RecordedDart[] {
  return darts.map(({ tip }) => ({
    tip,
    origin: proposed.find((other) => sameTip(other.tip, tip))?.origin ?? "hand",
  }));
}

export interface RecorderOptions {
  /** Whether volleys are to be recorded now. */
  enabled(): boolean;
  /** Null without a calibrated camera. */
  shoot(): Shot | null;
  send: Send;
  /** Tells the player what happened to a record. */
  report(message: string): void;
  newId(): string;
  /** Keeps the list of records across reloads. */
  load(): string | null;
  save(text: string): void;
}

export class Recorder {
  /** One entry per validated volley of the match, in order. */
  private past: Past[];
  private proposed: RecordedDart[] = [];
  /** How many of the first proposals were replaced by later ones. */
  private superseded = 0;
  private reading: unknown = null;
  private readingShot: Shot | null = null;
  private entry: Shot | null = null;
  /** The darts of the volley in the order of the list; null if not guided. */
  private throws: (Throw | null)[] = [];
  /** Whether the list may no longer be in the order of the throws. */
  private unordered = false;
  /** Whether a dart was removed from before another one. */
  private gap = false;
  /** Whether darts were entered without their origin or an image of them. */
  private unseen: boolean;
  /** Sends one at a time: a revision needs its volley to be there. */
  private queue: Promise<void> = Promise.resolve();

  /** @param current darts already in the volley, entered before a reload. */
  constructor(
    private readonly options: RecorderOptions,
    current: number,
  ) {
    this.unseen = current > 0;
    try {
      const past = JSON.parse(options.load() ?? "[]");
      this.past = Array.isArray(past) ? past : [];
    } catch {
      this.past = [];
    }
  }

  /** To call when a match starts or ends. */
  reset(): void {
    this.keep([]);
    this.clearVolley();
  }

  /**
   * Darts were just added to the current volley, by hand or as proposals.
   * @param guided with auto detection on, how the dart added was signalled, and
   *   whether it may have been thrown before the one listed ahead of it.
   */
  added(darts: readonly RecordedDart[], guided?: { signal: Signal; late: boolean }): void {
    this.proposed.push(...darts.filter(({ origin }) => origin !== "hand"));
    this.entry = this.shoot();
    this.unordered ||= this.gap || Boolean(guided?.late);
    this.throws.push(
      ...darts.map(() => (guided ? { signal: guided.signal, shot: this.entry } : null)),
    );
    // An earlier image would not show these darts.
    if (!this.entry) this.unseen = true;
  }

  /**
   * Every dart of the volley was just replaced by a new proposal.
   * @param doubtful whether it may not list the darts in the same order.
   */
  replaced(darts: readonly RecordedDart[], doubtful = false): void {
    this.unordered ||= doubtful;
    this.superseded = this.proposed.length;
    this.proposed.push(...darts);
  }

  /** The dart `index` of the `count` of the current volley was removed. */
  removed(index: number, count: number): void {
    this.throws.splice(index, 1);
    // A dart added from now on goes after darts thrown later than the removed one.
    this.gap ||= index < count - 1;
  }

  /** What the camera shows now, if volleys are to be recorded. */
  shoot(): Shot | null {
    return this.options.enabled() ? this.options.shoot() : null;
  }

  /** The vision model answered about the current volley. */
  read(reading: unknown, shot: Shot | null): void {
    this.reading = reading;
    this.readingShot = shot;
  }

  /**
   * The volley number `index` is validated.
   * @param closed whether the rules took no more darts, so that the board may
   *   hold more than are listed.
   * @returns once the record is sent, or has failed.
   */
  validate(index: number, darts: readonly Dart[], game: string, closed = false): Promise<void> {
    const time = new Date().toISOString();
    if (index < this.past.length) this.revise(index, darts, time, closed);
    else this.create(index, darts, game, time, closed);
    this.clearVolley();
    return this.queue;
  }

  private create(
    index: number,
    darts: readonly Dart[],
    game: string,
    time: string,
    closed: boolean,
  ): void {
    // An empty volley with nothing proposed says nothing about the board.
    const worth = !this.unseen && (darts.length > 0 || this.proposed.length > 0);
    const validation = worth ? this.shoot() : null;
    const entry = worth && this.options.enabled() ? this.entry : null;
    const past = [...this.past];
    // Volleys validated before this recorder knew the match have no record.
    while (past.length < index) past.push(null);
    if (!entry && !validation) {
      this.keep([...past, null]);
      return;
    }
    const id = this.options.newId();
    const final = withOrigins(darts, this.proposed);
    const proposed = this.proposed.slice(-12);
    const standing = this.proposed.slice(this.superseded);
    const accepted = !standing.length || sameDarts(darts, standing);
    this.keep([...past, { id, darts: final }]);
    this.post("/volleys", {
      id,
      time,
      mark: accepted ? "validated" : "corrected",
      darts: final,
      closed,
      game,
      view: { size: VIEW_SIZE, spanMm: VIEW_SPAN_MM },
      proposed,
      reading: this.reading,
      ...this.guided(darts.length),
      shots: { entry, validation, reading: this.readingShot },
    });
  }

  /** What a volley entirely entered with auto detection adds to its record. */
  private guided(count: number): { throws?: Throw[]; orderCertain?: boolean } {
    const { throws } = this;
    if (!count || throws.length !== count || throws.includes(null)) return {};
    return { throws: throws as Throw[], orderCertain: !this.unordered };
  }

  /** A volley validated again, after being reopened. */
  private revise(index: number, darts: readonly Dart[], time: string, closed: boolean): void {
    const known = this.past[index];
    if (!known || sameDarts(darts, known.darts)) return;
    const past = [...this.past];
    const final = withOrigins(darts, [...known.darts, ...this.proposed]);
    past[index] = { id: known.id, darts: final };
    this.keep(past);
    this.post(`/volleys/${known.id}/revisions`, {
      time,
      mark: "corrected",
      darts: final,
      closed,
      // Darts changed afterwards may no longer be listed as they were thrown.
      orderCertain: false,
    });
  }

  private post(path: string, body: unknown): void {
    this.queue = this.queue.then(() =>
      this.options.send(path, body).then(
        () => this.options.report("Volley recorded."),
        (error: Error) => this.options.report(`Volley not recorded: ${error.message}`),
      ),
    );
  }

  private keep(past: Past[]): void {
    this.past = past;
    this.options.save(JSON.stringify(past));
  }

  private clearVolley(): void {
    this.proposed = [];
    this.superseded = 0;
    this.reading = this.readingShot = this.entry = null;
    this.unseen = false;
    this.throws = [];
    this.unordered = this.gap = false;
  }
}
