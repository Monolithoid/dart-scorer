/** The game on screen: setup, scores, and darts placed on the board view. */

import { canvasPoint, showLoupe } from "../loupe";
import type { Pixels } from "../rectify";
import { Detector, type DetectorState } from "../detection/detector";
import { toGrey } from "../detection/image";
import type { Lean } from "../detection/tip";
import type { Point } from "../homography";
import { boardToView, viewToBoard } from "../view";
import {
  addDart,
  canAddDart,
  canReopenVolley,
  dartScore,
  DARTS_PER_VOLLEY,
  MAX_PLAYERS,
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
import { isDrafting, rulesOf, type SavedMatch } from "./setup";
import { loadMatch, saveMatch } from "./storage";
import { TEAM_NAMES } from "./tug";

/** How close to a marker, in screen pixels, a press grabs it instead of adding a dart. */
const GRAB_WHILE_ADDING = 6;
/** The same when no dart can be added: grabbing is then the only meaning. */
const GRAB_WHEN_FULL = 24;

export interface GamePanel {
  /** Whether a match is on screen. */
  active(): boolean;
  /** Draws the darts of the current volley over the board view. */
  draw(context: CanvasRenderingContext2D): void;
  /** Looks for darts in a new rectified image of the camera. */
  watch(view: Pixels, leans: readonly Lean[]): void;
  /** To call when the camera or its calibration changes. */
  restartDetection(): void;
}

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
 */
export function gamePanel(
  view: HTMLCanvasElement,
  loupe: HTMLCanvasElement,
  redraw: () => void,
): GamePanel {
  const setup = element<HTMLFormElement>("#setup");
  const play = element<HTMLDivElement>("#play");
  const gameSelect = element<HTMLSelectElement>("#game");
  const countSelect = element<HTMLSelectElement>("#player-count");
  const nameList = element<HTMLDivElement>("#names");
  const doubleOutLabel = element<HTMLLabelElement>("#double-out-label");
  const teamsBox = element<HTMLDivElement>("#teams");
  const teamFields = [...teamsBox.querySelectorAll("textarea")];
  const rope = element<HTMLOListElement>("#rope");
  const autoDetect = element<HTMLInputElement>("#auto-detect");
  const emptyButton = element<HTMLButtonElement>("#board-empty");
  const detectionLine = element<HTMLSpanElement>("#detection");
  const randomButton = element<HTMLButtonElement>("#random-sector");
  const doubleOut = element<HTMLInputElement>("#double-out");
  const scores = element<HTMLOListElement>("#scores");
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

  const detector = new Detector();

  function restartDetection(): void {
    detector.reset();
    emptyButton.disabled = !autoDetect.checked;
    detectionLine.textContent = autoDetect.checked ? DETECTION_MESSAGES.unset : "";
  }

  /** What went wrong with the last drafting dart. */
  let draftError = "";

  const rules = () => rulesOf(saved!);

  /** One name field per player, keeping what was typed. */
  function showNameFields(): void {
    const count = Number(countSelect.value);
    while (nameList.children.length > count) nameList.lastElementChild!.remove();
    while (nameList.children.length < count) {
      const input = document.createElement("input");
      const label = `Player ${nameList.children.length + 1}`;
      input.name = "player";
      input.maxLength = 20;
      input.placeholder = label;
      input.setAttribute("aria-label", label);
      nameList.append(input);
    }
  }

  /** Adapts the setup form to the chosen game. */
  function showSetup(): void {
    const killer = gameSelect.value === "killer";
    const min = killer ? MIN_PLAYERS : 1;
    const count = Math.max(min, Number(countSelect.value) || 2);
    countSelect.replaceChildren(
      ...Array.from({ length: MAX_PLAYERS - min + 1 }, (_, i) => {
        const n = min + i;
        return new Option(`${n} player${n > 1 ? "s" : ""}`, String(n));
      }),
    );
    countSelect.value = String(count);
    doubleOutLabel.hidden = gameSelect.value !== "501";
    // Tug of war is played by two teams of any size.
    const tug = gameSelect.value === "tug";
    countSelect.hidden = nameList.hidden = tug;
    teamsBox.hidden = !tug;
    showNameFields();
  }

  /** The match described by the setup form. */
  function chosenSetup(): SavedMatch {
    if (gameSelect.value === "tug") {
      // One member per line.
      const members = (field: HTMLTextAreaElement) =>
        field.value
          .split("\n")
          .map((name) => name.trim())
          .filter(Boolean);
      return {
        game: "tug",
        teams: [members(teamFields[0]), members(teamFields[1])],
        first: Math.random() < 0.5 ? 0 : 1,
        match: newMatch([...TEAM_NAMES]),
      };
    }
    const players = [...nameList.querySelectorAll("input")].map(
      (input, i) => input.value.trim() || `Player ${i + 1}`,
    );
    const match = newMatch(players);
    if (gameSelect.value === "clock") return { game: "clock", match };
    return gameSelect.value === "killer"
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
    scores.replaceChildren(
      ...saved!.match.players.map((name, i) => {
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
        return item;
      }),
    );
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
    setup.hidden = saved !== null;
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
      redraw();
      return;
    }
    const situation = rules()(match);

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
    nextButton.disabled = over;
    reopenButton.disabled = !canReopenVolley(match);
    redraw();
  }

  /** Puts a dart in place of the dart `index`, or adds it. */
  function place(index: number | null, dart: Dart): void {
    selected = null;
    update(
      index === null ? addDart(saved!.match, dart, rules()) : moveDart(saved!.match, index, dart),
    );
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
    if (aiming?.pointer === event.pointerId) aim(event);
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

  gameSelect.addEventListener("change", showSetup);
  countSelect.addEventListener("change", showNameFields);
  setup.addEventListener("submit", (event) => {
    event.preventDefault();
    selected = null;
    draftError = "";
    saved = chosenSetup();
    update(saved.match);
    // Darts of the last game may still be on the board.
    detector.endVolley();
  });
  autoDetect.addEventListener("change", restartDetection);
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
    update(removeDart(saved!.match, index));
  });
  nextButton.addEventListener("click", () => {
    selected = null;
    detector.endVolley();
    update(nextVolley(saved!.match, rules()));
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
    update(reopenVolley(saved!.match));
  });
  endButton.addEventListener("click", () => {
    const over = !isDrafting(saved!) && rules()(saved!.match).winner !== null;
    if (!over && !confirm("End this game? Its scores will be lost.")) return;
    saved = selected = null;
    stopAiming();
    saveMatch(null);
    render();
    redraw();
  });

  showSetup();
  restartDetection();
  render();

  return {
    active: () => saved !== null,
    restartDetection,
    watch(image, leans) {
      // While a dart is placed by hand, detection waits: nothing gets lost.
      if (!saved || !autoDetect.checked || aiming) return;
      const found = detector.see(toGrey(image), leans);
      detectionLine.textContent = DETECTION_MESSAGES[detector.state];
      if (found?.type !== "dart") return;
      const dart = { tip: viewToBoard(found.tip) };
      if (isDrafting(saved)) draft(draftSector(saved.sectors, dart));
      else if (canAddDart(saved.match, rules())) update(addDart(saved.match, dart, rules()));
    },
    draw(context) {
      if (!saved) return;
      const shown: (Dart | undefined)[] = [...saved.match.current];
      if (aiming) shown[aiming.index ?? shown.length] = aiming.dart;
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
    },
  };
}
