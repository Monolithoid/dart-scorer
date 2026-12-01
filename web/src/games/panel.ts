/** The game on screen: setup, scores, and darts placed on the board view. */

import { canvasPoint, showLoupe } from "../loupe";
import type { Point } from "../homography";
import { boardToView, viewToBoard } from "../view";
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
import { loadMatch, saveMatch, type SavedMatch } from "./storage";
import { x01Rules } from "./x01";

/** How close to a marker, in screen pixels, a press grabs it instead of adding a dart. */
const GRAB_WHILE_ADDING = 6;
/** The same when no dart can be added: grabbing is then the only meaning. */
const GRAB_WHEN_FULL = 24;

export interface GamePanel {
  /** Whether a match is on screen. */
  active(): boolean;
  /** Draws the darts of the current volley over the board view. */
  draw(context: CanvasRenderingContext2D): void;
}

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
  const names = [...setup.querySelectorAll<HTMLInputElement>("input[name=player]")];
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

  const rules = () => x01Rules(saved!.doubleOut);

  function update(match: Match): void {
    saved = { ...saved!, match };
    saveMatch(saved);
    render();
  }

  function render(): void {
    setup.hidden = saved !== null;
    play.hidden = saved === null;
    if (!saved) return;
    const { match } = saved;
    const situation = rules()(match);

    scores.replaceChildren(
      ...match.players.map((name, i) => {
        const item = document.createElement("li");
        const label = document.createElement("span");
        const score = document.createElement("strong");
        label.textContent = name;
        score.textContent = situation.scores[i];
        item.append(label, score);
        item.classList.toggle("active", i === situation.player);
        return item;
      }),
    );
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
    if (!saved || aiming || event.button !== 0 || rules()(saved.match).winner !== null) return;
    const point = canvasPoint(view, event);
    const index = target(point);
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
    place(index, dart);
  });
  // The gesture was interrupted: pointer cancelled, or the view hidden.
  for (const type of ["pointercancel", "lostpointercapture"] as const) {
    view.addEventListener(type, (event) => {
      if (aiming?.pointer !== event.pointerId) return;
      stopAiming();
      render();
    });
  }

  setup.addEventListener("submit", (event) => {
    event.preventDefault();
    const players = names.map((input) => input.value.trim()).filter(Boolean);
    saved = {
      game: "501",
      doubleOut: doubleOut.checked,
      match: newMatch(players.length ? players : ["Player 1"]),
    };
    selected = null;
    update(saved.match);
  });
  missButton.addEventListener("click", () => place(selected, { tip: null }));
  removeButton.addEventListener("click", () => {
    const index = selected!;
    selected = null;
    update(removeDart(saved!.match, index));
  });
  nextButton.addEventListener("click", () => {
    selected = null;
    update(nextVolley(saved!.match, rules()));
  });
  reopenButton.addEventListener("click", () => {
    selected = null;
    update(reopenVolley(saved!.match));
  });
  endButton.addEventListener("click", () => {
    const over = rules()(saved!.match).winner !== null;
    if (!over && !confirm("End this game? Its scores will be lost.")) return;
    saved = selected = null;
    stopAiming();
    saveMatch(null);
    render();
    redraw();
  });

  render();

  return {
    active: () => saved !== null,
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
