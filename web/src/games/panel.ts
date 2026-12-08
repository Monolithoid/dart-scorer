/** The game on screen: setup, scores, and darts placed on the board view. */

import { canvasPoint, showLoupe } from "../loupe";
import type { Pixels } from "../rectify";
import { Detector, type DetectorState } from "../detection/detector";
import { toGrey } from "../detection/image";
import type { Point } from "../homography";
import { cue } from "../guide";
import { guideScreen } from "../guide-screen";
import { replacing } from "../llm-darts";
import { Recorder, type Origin, type Shot, type Signal } from "../recorder";
import { recorderOptions } from "../record-options";
import { showTab } from "../tabs";
import { boardToView, viewToBoard } from "../view";
import type { Viewpoint } from "../viewpoint";
import {
  addDart,
  canAddDart,
  canReopenVolley,
  dartScore,
  DARTS_PER_VOLLEY,
  moveDart,
  newMatch,
  nextVolley,
  removeDart,
  reopenVolley,
  scoreLabel,
  type Dart,
  type Match,
} from "./match";
import { draftSector, MIN_PLAYERS, randomSector } from "./killer";
import { rosterPanel } from "./roster-panel";
import { isDrafting, rulesOf, type SavedMatch } from "./setup";
import { loadMatch, saveMatch } from "./storage";
import { TEAM_NAMES } from "./tug";
import { keepPlayed } from "./x01";

/** How close to a marker, in screen pixels, a press grabs it instead of adding a dart. */
const GRAB_WHILE_ADDING = 6;
/** The same when no dart can be added: grabbing is then the only meaning. */
const GRAB_WHEN_FULL = 24;
/** How long the thrower is told to wait once a dart is taken, in milliseconds. */
const TAKEN_MS = 1000;

export interface GamePanel {
  /** Whether a match is on screen. */
  active(): boolean;
  /** Draws the darts of the current volley over the board view. */
  draw(context: CanvasRenderingContext2D): void;
  /** Looks for darts in a new rectified image of the camera. */
  watch(view: Pixels, viewpoint: Viewpoint | null): void;
  /** To call when the camera or its calibration changes. */
  restartDetection(): void;
  /**
   * The calibration has followed a move of the camera: detection goes on by
   * itself if the board was empty, else it waits to be told so.
   */
  cameraRealigned(): void;
  /**
   * Enters darts read by someone else in the volley, only if it is still empty:
   * what the player entered is never replaced. Nothing is entered while auto
   * detection is on, which would count the same darts again.
   * @returns how many were entered.
   */
  fill(darts: readonly (Dart & { origin: Origin })[]): number;
  /** Keeps with the record of the volley what the vision model answered. */
  noteReading(reading: unknown, shot: Shot | null): void;
  /** What the camera shows now, if volleys are to be recorded. */
  shoot(): Shot | null;
  /** Who reads a volley entirely detected, with no dart touched by hand. */
  onDetected(read: VolleyReader): void;
}

/**
 * @param images the rectified view as each dart was detected, as base64 JPEG.
 * @param replace puts the darts read, in the same order, in place of the detected
 *   ones, if the volley was left alone meanwhile; false otherwise.
 */
export type VolleyReader = (
  images: string[],
  replace: (darts: readonly (Dart & { origin: Origin })[]) => boolean,
) => Promise<void> | null;

const DETECTION_MESSAGES: Record<DetectorState, string> = {
  unset: "Take the darts out, then press “Board is empty”.",
  starting: "Keep the board empty and still…",
  moving: "Waiting for a still image…",
  watching: "Watching for darts.",
  clearing: "Remove the darts.",
  blocked:
    "The image changed too much. Clear the view, or take the darts out and press " +
    "“Board is empty”.",
};

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

/**
 * @param view canvas showing the board, in view pixels.
 * @param redraw repaints that canvas at once.
 * @param shoot what the camera shows now; null without a calibrated camera.
 * @param calibrated whether the camera is running and calibrated.
 * @param viewJpeg the rectified view now on screen, as a base64 JPEG.
 */
export function gamePanel(
  view: HTMLCanvasElement,
  loupe: HTMLCanvasElement,
  redraw: () => void,
  shoot: () => Shot | null,
  calibrated: () => boolean,
  viewJpeg: () => string,
): GamePanel {
  const setup = element<HTMLFormElement>("#setup");
  const play = element<HTMLDivElement>("#play");
  const noGame = element<HTMLDivElement>("#no-game");
  const inProgress = element<HTMLParagraphElement>("#in-progress");
  const rosterTitle = element<HTMLLegendElement>("#roster-title");
  const doubleOutLabel = element<HTMLLabelElement>("#double-out-label");
  const rope = element<HTMLOListElement>("#rope");
  const autoDetect = element<HTMLInputElement>("#auto-detect");
  const emptyButton = element<HTMLButtonElement>("#board-empty");
  const detectionLine = element<HTMLSpanElement>("#detection");
  const randomButton = element<HTMLButtonElement>("#random-sector");
  const doubleOut = element<HTMLInputElement>("#double-out");
  const startGame = element<HTMLButtonElement>("#start-game");
  const setupHint = element<HTMLParagraphElement>("#setup-hint");
  const scores = element<HTMLOListElement>("#scores");
  const standings = element<HTMLOListElement>("#standings");
  const darts = element<HTMLDivElement>("#darts");
  const message = element<HTMLParagraphElement>("#volley");
  const missButton = element<HTMLButtonElement>("#miss");
  const removeButton = element<HTMLButtonElement>("#remove-dart");
  const nextButton = element<HTMLButtonElement>("#next-volley");
  const reopenButton = element<HTMLButtonElement>("#reopen-volley");
  const endButton = element<HTMLButtonElement>("#end-game");

  let saved: SavedMatch | null = loadMatch();
  /** Dart of the current volley chosen to be moved or removed. */
  let selected: number | null = null;
  /**
   * Dart being placed under the pointer; index null for a new one. The offset
   * from the pointer to the dart is kept when an existing dart is grabbed.
   */
  let aiming: { index: number | null; dart: Dart; offset: Point; pointer: number } | null = null;

  /** Last move of a mouse or a stylus over the board; null when it is elsewhere. */
  let hover: PointerEvent | null = null;

  const detector = new Detector();
  const withDetection = () => {
    const shot = shoot();
    return shot && { ...shot, detection: autoDetect.checked ? detector.state : "off" };
  };
  const recorder = new Recorder(recorderOptions(withDetection), saved?.match.current.length ?? 0);

  /** Whether the image moved since a dart was last taken or the board cleared. */
  let moved = false;
  let takenUntil = 0;
  // Made below, once the detection can be restarted.
  let guide: ReturnType<typeof guideScreen> | null = null;
  /** The view as each dart of the volley was detected. */
  let views: string[] = [];
  /** Whether a dart of the volley was entered or changed by hand. */
  let handled = false;
  let reader: VolleyReader | null = null;
  /** The volley being read; null when none is. */
  let beingRead: object | null = null;

  function newVolley(touched = false): void {
    views = [];
    handled = touched;
    beingRead = null;
  }

  /** Has the volley read once its third dart is detected, if no hand was needed. */
  function readVolley(): void {
    if (handled || views.length !== DARTS_PER_VOLLEY || !reader) return;
    if (saved!.match.current.length !== DARTS_PER_VOLLEY || isOver()) return;
    const volley = {};
    const done = reader([...views], (read) => {
      // Changed or gone since: what the player did is never replaced.
      if (beingRead !== volley || handled || aiming || isOver() || read.length !== DARTS_PER_VOLLEY) {
        return false;
      }
      selected = null;
      const { darts, doubtful } = replacing(saved!.match.current, read);
      recorder.replaced(darts, doubtful);
      update(darts.reduce((match, { tip }, i) => moveDart(match, i, { tip }), saved!.match));
      return true;
    });
    if (!done) return;
    beingRead = volley;
    showCue();
    void done.finally(() => {
      if (beingRead !== volley) return;
      beingRead = null;
      showCue();
    });
  }

  /** Tells the thrower what to do now. */
  function showCue(): void {
    if (!guide?.on() || !saved) return;
    const drafting = isDrafting(saved);
    const situation = drafting ? null : rulesOf(saved)(saved.match);
    guide.show(
      cue({
        calibrated: calibrated(),
        drafting,
        over: situation !== null && situation.winner !== null,
        canAdd: !drafting && canAddDart(saved.match, rules()),
        darts: saved.match.current.length,
        detector: detector.state,
        justTaken: performance.now() < takenUntil,
        unseen: moved && detector.state === "watching",
        reading: beingRead !== null,
      }),
    );
  }

  /** A dart just joined the volley: the next one waits a moment. */
  function taken(): void {
    moved = false;
    if (!guide?.on()) return;
    takenUntil = performance.now() + TAKEN_MS;
    guide.taken();
    setTimeout(showCue, TAKEN_MS);
  }

  function restartDetection(): void {
    detector.reset();
    moved = false;
    emptyButton.disabled = !autoDetect.checked;
    detectionLine.textContent = autoDetect.checked ? DETECTION_MESSAGES.unset : "";
    // The images of the volley no longer belong together.
    newVolley(Boolean(saved?.match.current.length));
    guide?.sync();
    showCue();
  }

  function cameraRealigned(): void {
    const empty = autoDetect.checked && !saved?.match.current.length && detector.seenEmpty;
    restartDetection();
    if (empty) {
      detector.start();
      detectionLine.textContent = DETECTION_MESSAGES[detector.state];
      showCue();
    }
  }

  /** What went wrong with the last drafting dart. */
  let draftError = "";

  const rules = () => rulesOf(saved!);

  const chosenGame = () => new FormData(setup).get("game") as string;

  /** Whether the match on screen has a winner. */
  const isOver = () => !isDrafting(saved!) && rules()(saved!.match).winner !== null;

  /** What is missing to start the chosen game, or an empty string. */
  function missing(): string {
    const { lineup, teams } = roster.roster();
    if (chosenGame() === "tug") {
      return teams.every((team) => team.length) ? "" : "Put at least one player in each team.";
    }
    const min = chosenGame() === "killer" ? MIN_PLAYERS : 1;
    if (lineup.length >= min) return "";
    return `Pick at least ${min} player${min > 1 ? "s" : ""}, in throwing order.`;
  }

  function showMissing(): void {
    setupHint.textContent = missing();
    setupHint.hidden = !setupHint.textContent;
    startGame.disabled = !setupHint.hidden;
  }

  // Not there yet while the roster panel, which reports its first state, is made.
  let ready = false;
  const roster = rosterPanel(() => {
    if (ready) showMissing();
  });
  ready = true;

  /** Adapts the setup form to the chosen game. */
  function showSetup(): void {
    const game = chosenGame();
    // Tug of war is played by two teams of any size.
    const tug = game === "tug";
    rosterTitle.textContent = tug ? "Teams" : "Players";
    roster.setTeamPlay(tug);
    showMissing();
  }

  /** The match described by the setup form. */
  function chosenSetup(): SavedMatch {
    const game = chosenGame();
    const { lineup, teams } = roster.roster();
    if (game === "tug") {
      return {
        game: "tug",
        teams: [[...teams[0]], [...teams[1]]],
        first: Math.random() < 0.5 ? 0 : 1,
        match: newMatch([...TEAM_NAMES]),
      };
    }
    const match = newMatch([...lineup]);
    if (game === "clock") return { game: "clock", match };
    return game === "killer"
      ? { game: "killer", sectors: [], match }
      : { game: "501", doubleOut: doubleOut.checked, match };
  }

  /** Gives the next player of a killer game the sector of a dart. */
  function draft(sector: number | null): void {
    if (!saved || !isDrafting(saved)) return;
    draftError = sector === null ? "No free sector there, throw again. " : "";
    if (sector !== null) saved = { ...saved, sectors: [...saved.sectors, sector] };
    saveMatch(saved);
    render();
  }

  function update(match: Match): void {
    saved = { ...saved!, match };
    saveMatch(saved);
    render();
  }

  function showScores(values: string[], active: number, details?: string[]): void {
    // Above the board, the player at it; beside it, everybody when there are more.
    const items = () =>
      saved!.match.players.map((name, i) => {
        const item = document.createElement("li");
        const label = document.createElement("span");
        const score = document.createElement("strong");
        label.textContent = name;
        score.textContent = values[i] ?? "?";
        item.append(label, score);
        if (details) {
          const detail = document.createElement("small");
          detail.textContent = details[i];
          item.append(detail);
        }
        item.classList.toggle("active", i === active);
        if (i === active) item.setAttribute("aria-current", "true");
        return item;
      });
    scores.replaceChildren(...items().filter((_, i) => i === active));
    standings.replaceChildren(...items());
    standings.hidden = saved!.match.players.length < 2;
  }

  /** The numbers from 1 to 20, coloured by the team holding them. */
  function showRope(position: number | undefined): void {
    rope.hidden = position === undefined;
    if (position === undefined) return;
    rope.replaceChildren(
      ...Array.from({ length: 20 }, (_, i) => {
        const item = document.createElement("li");
        item.textContent = String(i + 1);
        item.className = i < position ? "team-a" : "team-b";
        return item;
      }),
    );
  }

  function render(): void {
    noGame.hidden = saved !== null;
    inProgress.hidden = saved === null || isOver();
    play.hidden = saved === null;
    if (!saved) return;
    const { match } = saved;
    const drafting = isDrafting(saved);
    for (const button of [missButton, removeButton, nextButton, darts]) {
      button.hidden = drafting;
    }
    randomButton.hidden = !drafting;
    reopenButton.textContent = drafting ? "Undo sector" : "Previous volley";
    if (isDrafting(saved)) {
      doubleOutLabel.hidden = true;
      showRope(undefined);
      const next = saved.sectors.length;
      showScores(
        saved.sectors.map((sector) => String(sector)),
        next,
      );
      message.textContent =
        `${draftError}${match.players[next]}: throw with your weak hand and touch ` +
        "the sector hit on the board, or draw one at random.";
      reopenButton.disabled = next === 0;
      showCue();
      redraw();
      return;
    }
    const situation = rules()(match);
    doubleOutLabel.hidden = saved.game !== "501";
    if (saved.game === "501") doubleOut.checked = saved.doubleOut;

    showScores(situation.scores, situation.player, situation.details);
    showRope(situation.rope);
    darts.replaceChildren(
      ...Array.from({ length: DARTS_PER_VOLLEY }, (_, i) => {
        const button = document.createElement("button");
        const dart = match.current[i];
        button.type = "button";
        button.textContent = dart ? scoreLabel(dartScore(dart)) : "–";
        button.disabled = !dart || situation.winner !== null;
        button.setAttribute("aria-pressed", String(i === selected));
        button.classList.toggle("ignored", Boolean(dart) && i >= situation.used);
        button.addEventListener("click", () => {
          selected = selected === i ? null : i;
          render();
        });
        return button;
      }),
    );
    message.textContent =
      situation.winner === null
        ? `${match.players[situation.player]}: ${situation.message}`
        : situation.message;
    const over = situation.winner !== null;
    missButton.disabled = over || (selected === null && !canAddDart(match, rules()));
    removeButton.disabled = over || selected === null;
    nextButton.disabled = doubleOut.disabled = over;
    reopenButton.disabled = !canReopenVolley(match);
    showCue();
    redraw();
  }

  /** Puts a dart in place of the dart `index`, or adds it. */
  function place(index: number | null, dart: Dart): void {
    selected = null;
    if (index !== null) {
      handled = true;
      update(moveDart(saved!.match, index, dart));
      return;
    }
    let guided: { signal: Signal; late: boolean } | undefined;
    if (guide?.on()) {
      // A planted dart that nothing moved for was there before the last one was taken.
      const late = dart.tip !== null && !moved && saved!.match.current.length > 0;
      guided = { signal: dart.tip ? "hand" : "miss", late };
    }
    recorder.added([{ ...dart, origin: "hand" }], guided);
    handled = true;
    detector.accept();
    taken();
    update(addDart(saved!.match, dart, rules()));
  }

  /** The dart a press acts on: an existing one, a new one (null) or none. */
  function target(point: Point): number | null | undefined {
    const match = saved!.match;
    if (selected !== null) return selected;
    const adding = canAddDart(match, rules());
    // View pixels per screen pixel: a finger is as wide on a small screen.
    const scale = view.width / view.getBoundingClientRect().width;
    let nearest: number | undefined;
    let distance = (adding ? GRAB_WHILE_ADDING : GRAB_WHEN_FULL) * scale;
    match.current.forEach(({ tip }, i) => {
      if (!tip) return;
      const marker = boardToView(tip);
      const d = Math.hypot(marker.x - point.x, marker.y - point.y);
      if (d <= distance) [nearest, distance] = [i, d];
    });
    return nearest ?? (adding ? null : undefined);
  }

  function aim(event: PointerEvent): void {
    const { x, y } = canvasPoint(view, event);
    const { offset } = aiming!;
    aiming!.dart = { tip: viewToBoard({ x: x + offset.x, y: y + offset.y }) };
    redraw();
    showLoupe(loupe, view, event);
    message.textContent = scoreLabel(dartScore(aiming!.dart));
  }

  function stopAiming(): void {
    aiming = null;
    loupe.hidden = true;
    // A mouse still over the board gets the loupe back at the next drawing.
  }

  view.addEventListener("pointerdown", (event) => {
    if (!saved || aiming || event.button !== 0) return;
    const drafting = isDrafting(saved);
    if (!drafting && rules()(saved.match).winner !== null) return;
    const point = canvasPoint(view, event);
    const index = drafting ? null : target(point);
    if (index === undefined) return;
    // A grabbed dart follows the pointer; a chosen or new one goes under it.
    const grabbed = index !== null && selected === null;
    const tip = grabbed ? saved.match.current[index].tip! : null;
    const marker = tip ? boardToView(tip) : point;
    const offset = { x: marker.x - point.x, y: marker.y - point.y };
    view.setPointerCapture(event.pointerId);
    aiming = { index, dart: { tip: null }, offset, pointer: event.pointerId };
    aim(event);
  });
  view.addEventListener("pointermove", (event) => {
    if (aiming) {
      if (aiming.pointer === event.pointerId) aim(event);
      return;
    }
    // A finger does not hover: its move without a press is none.
    if (!saved || event.pointerType === "touch") return;
    hover = event;
    redraw();
  });
  view.addEventListener("pointerleave", () => {
    hover = null;
    if (!aiming) loupe.hidden = true;
  });
  // On release, so that the dart can be slid into place using the loupe.
  view.addEventListener("pointerup", (event) => {
    if (aiming?.pointer !== event.pointerId) return;
    aim(event);
    const { index, dart } = aiming;
    stopAiming();
    if (isDrafting(saved!)) draft(draftSector(saved!.sectors, dart));
    else place(index, dart);
  });
  // The gesture was interrupted: pointer cancelled, or the view hidden.
  for (const type of ["pointercancel", "lostpointercapture"] as const) {
    view.addEventListener(type, (event) => {
      if (aiming?.pointer !== event.pointerId) return;
      stopAiming();
      render();
    });
  }

  setup.addEventListener("change", (event) => {
    if ((event.target as HTMLInputElement).name === "game") showSetup();
  });
  setup.addEventListener("submit", (event) => {
    event.preventDefault();
    if (missing()) return;
    if (saved && !isOver() && !confirm("Replace the game in progress? Its scores will be lost.")) {
      return;
    }
    stopAiming();
    selected = null;
    draftError = "";
    saved = chosenSetup();
    recorder.reset();
    newVolley();
    update(saved.match);
    // Darts of the last game may still be on the board.
    detector.endVolley();
    showTab("game");
  });
  autoDetect.addEventListener("change", () => {
    restartDetection();
    redraw();
  });
  emptyButton.addEventListener("click", () => {
    detector.start();
    detectionLine.textContent = "Waiting for the calibrated camera…";
  });
  randomButton.addEventListener("click", () => {
    if (saved && isDrafting(saved)) draft(randomSector(saved.sectors, Math.random()));
  });
  missButton.addEventListener("click", () => place(selected, { tip: null }));
  removeButton.addEventListener("click", () => {
    const index = selected!;
    selected = null;
    handled = true;
    recorder.removed(index, saved!.match.current.length);
    update(removeDart(saved!.match, index));
  });
  nextButton.addEventListener("click", () => {
    selected = null;
    const { match } = saved!;
    const next = nextVolley(match, rules());
    if (next !== match) {
      const { closed } = rules()(match);
      void recorder.validate(match.volleys.length, match.current, saved!.game, closed);
    }
    // After the record, which tells the state the volley was played in.
    detector.endVolley();
    moved = false;
    if (next !== match) newVolley();
    update(next);
  });
  reopenButton.addEventListener("click", () => {
    selected = null;
    if (saved && isDrafting(saved)) {
      draftError = "";
      saved = { ...saved, sectors: saved.sectors.slice(0, -1) };
      update(saved.match);
      return;
    }
    detector.resumeVolley();
    newVolley(true);
    const match = reopenVolley(saved!.match);
    // The reopened volley is played again, under the current setting.
    if (saved!.game === "501") {
      saved = { ...saved!, played: saved!.played?.slice(0, match.volleys.length) };
    }
    update(match);
  });
  // Applies from the current volley on.
  doubleOut.addEventListener("change", () => {
    if (saved?.game !== "501") return;
    const played = keepPlayed(saved.doubleOut, saved.played ?? [], saved.match.volleys.length);
    saved = { ...saved, doubleOut: doubleOut.checked, played };
    update(saved.match);
  });
  // Space validates the volley, whichever control of the game has the focus.
  for (const type of ["keydown", "keyup"] as const) {
    document.addEventListener(type, (event) => {
      const { key, ctrlKey, altKey, metaKey } = event;
      if (key !== " " || ctrlKey || altKey || metaKey) return;
      // Not shown: another tab is on screen, or sectors are being drafted.
      if (nextButton.offsetParent === null) return;
      // Neither scrolls the page nor presses the focused button.
      event.preventDefault();
      if (type === "keydown" && !event.repeat && !aiming) nextButton.click();
    });
  }
  document.addEventListener("keydown", (event) => {
    const { key, ctrlKey, altKey, metaKey, repeat } = event;
    if (key.toLowerCase() !== "m" || ctrlKey || altKey || metaKey || repeat || aiming) return;
    // Not shown on another tab.
    if (missButton.offsetParent === null) return;
    // The key adds a miss: it never turns a chosen dart into one.
    selected = null;
    render();
    // A disabled button ignores the click.
    missButton.click();
  });
  endButton.addEventListener("click", () => {
    if (!isOver() && !confirm("End this game? Its scores will be lost.")) return;
    saved = selected = null;
    stopAiming();
    saveMatch(null);
    recorder.reset();
    newVolley();
    render();
    redraw();
    showTab("players");
  });

  guide = guideScreen(redraw);
  showSetup();
  restartDetection();
  render();

  return {
    active: () => saved !== null,
    restartDetection,
    cameraRealigned,
    fill(read) {
      if (!saved || isDrafting(saved) || aiming || autoDetect.checked) return 0;
      const { match } = saved;
      if (match.current.length || !read.length || !canAddDart(match, rules())) return 0;
      selected = null;
      // A dart after a bust or a winning one is left out.
      const filled = read.reduce((next, { tip }) => addDart(next, { tip }, rules()), match);
      recorder.added(filled.current.map(({ tip }, i) => ({ tip, origin: read[i].origin })));
      update(filled);
      return filled.current.length;
    },
    noteReading(reading, shot) {
      // A reading made while drafting sectors is about no volley.
      if (saved && !isDrafting(saved)) recorder.read(reading, shot);
    },
    shoot: () => recorder.shoot(),
    onDetected(read) {
      reader = read;
    },
    watch(image, viewpoint) {
      // While a dart is placed by hand, detection waits: nothing gets lost.
      if (!saved || !autoDetect.checked || aiming) return;
      const found = detector.see(toGrey(image), viewpoint);
      detectionLine.textContent = DETECTION_MESSAGES[detector.state];
      if (detector.state === "moving" && !detector.accepting) moved = true;
      if (found?.type === "cleared") moved = false;
      if (found?.type !== "dart") {
        showCue();
        return;
      }
      const dart = { tip: viewToBoard(found.tip) };
      if (isDrafting(saved)) draft(draftSector(saved.sectors, dart));
      else if (canAddDart(saved.match, rules())) {
        recorder.added(
          [{ ...dart, origin: "detected" }],
          { signal: "detected", late: false },
        );
        views.push(viewJpeg());
        taken();
        update(addDart(saved.match, dart, rules()));
        readVolley();
      }
    },
    draw(context) {
      if (!saved) return;
      const shown: (Dart | undefined)[] = [...saved.match.current];
      if (aiming) shown[aiming.index ?? shown.length] = aiming.dart;
      // Under the darts, and gone while one is being aimed, loupe included.
      if (!aiming && !hover) guide?.draw(context);
      context.save();
      context.lineWidth = 2;
      context.font = "bold 20px sans-serif";
      shown.forEach((dart, i) => {
        if (!dart?.tip) return;
        const { x, y } = boardToView(dart.tip);
        context.strokeStyle = context.fillStyle = i === selected ? "#ff2d95" : "#ffe600";
        // A cross open in the middle, so that the tip stays visible.
        context.beginPath();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          context.moveTo(x + 3 * dx, y + 3 * dy);
          context.lineTo(x + 11 * dx, y + 11 * dy);
        }
        context.stroke();
        context.fillText(String(i + 1), x + 8, y - 8);
      });
      context.restore();
      // Last, to magnify the board as just drawn. Gone with the view off screen.
      if (view.offsetParent === null) hover = null;
      else if (hover && !aiming) showLoupe(loupe, view, hover);
    },
  };
}
