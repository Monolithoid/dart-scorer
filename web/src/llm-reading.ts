/**
 * The board read by a vision model. Asked by the player, the answer is entered in
 * the volley if it is still empty. With auto detection, a volley entirely
 * detected is sent by itself, and the answer replaces the detected darts. Offered
 * only if the server has a model.
 */

import { api } from "./api";
import type { GamePanel } from "./games/panel";
import { scoreLabel, type Dart } from "./games/match";
import { drawReadDarts, enteredDart, tipAgrees, type ReadDart } from "./llm-darts";
import type { Origin } from "./recorder";

export interface Reading {
  darts: ReadDart[];
  model: string;
  /** Reasoning effort asked for; empty when the model chooses. */
  effort: string;
  seconds: number;
  input_tokens: number;
  output_tokens: number;
}

/** @param time when the image was taken: darts may have landed since. */
export function describeReading(reading: Reading, time: string): string {
  const { darts, model, effort, seconds, input_tokens: input, output_tokens: output } = reading;
  const asked = effort ? `${model}, effort ${effort}` : model;
  const seen = darts.length ? darts.map(scoreLabel).join(" · ") : "no dart";
  const placed = darts.filter((dart) => dart.tip);
  const positions = placed.length
    ? ` Tips inside the zone read: ${placed.filter(tipAgrees).length} of ${darts.length}.`
    : "";
  return `LLM reads on the ${time} image: ${seen} (${asked}, ${seconds} s, ${input} + ${output} tokens).${positions}`;
}

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

export interface LlmReading {
  /** Draws over the board view the positions of the last answer. */
  draw(context: CanvasRenderingContext2D): void;
  /** Forgets the answer: to call when the camera or its calibration changes. */
  clear(): void;
}

/**
 * @param viewImage the rectified view as a base64 JPEG, with a note for the
 *   player about it; null without a camera.
 */
export function llmReading(
  viewImage: () => { image: string; note: string } | null,
  game: GamePanel,
): LlmReading {
  const panel = element("#opinion");
  const toggle = element<HTMLInputElement>("#ask-llm-on");
  const button = element<HTMLButtonElement>("#ask-llm");
  const answer = element("#llm-answer");
  /** Bumped when the answer on screen, or awaited, no longer applies. */
  let asked = 0;
  /** Darts of the answer on screen. */
  let read: ReadDart[] = [];

  function show(text: string): void {
    answer.textContent = text;
    answer.hidden = !text;
  }

  function clear(): void {
    asked++;
    read = [];
    button.disabled = false;
    show("");
  }

  /**
   * Asks about the last image, the earlier ones telling in which order the darts
   * landed. `use` takes the darts read and says what became of them.
   */
  async function send(
    images: readonly string[],
    note: string,
    use: (darts: (Dart & { origin: Origin })[]) => string,
  ): Promise<void> {
    clear();
    const request = asked;
    button.disabled = true;
    // The image the answer will be about, for the record of the volley.
    const shot = game.shoot();
    show(`Asking the LLM…${note}`);
    const time = new Date().toLocaleTimeString("en-GB");
    let reading: Reading;
    try {
      reading = await api<Reading>("/vision", "POST", {
        image: images.at(-1),
        earlier: images.slice(0, -1),
      });
    } catch (error) {
      if (request !== asked) return;
      button.disabled = false;
      show(`${(error as Error).message}${note}`);
      return;
    }
    // The volley it was about is gone.
    if (request !== asked) return;
    button.disabled = false;
    read = reading.darts;
    game.noteReading(reading, shot);
    const outcome = use(
      read.map((dart) => {
        const zone = dart.ring !== "miss" && !tipAgrees(dart);
        return { ...enteredDart(dart), origin: zone ? "llm-zone" : "llm" };
      }),
    );
    show(describeReading(reading, time) + outcome + note);
  }

  async function ask(): Promise<void> {
    const view = viewImage();
    if (!view) {
      show("Start and calibrate the camera first.");
      return;
    }
    await send([view.image], view.note && ` ${view.note}`, (darts) => {
      if (!darts.length) return "";
      const entered = game.fill(darts);
      return entered
        ? ` ${entered} of ${darts.length} entered: check each one.`
        : " Not entered: it takes an empty volley and auto detection off.";
    });
  }

  // With auto detection, a volley entirely detected is read without being asked.
  game.onDetected((images, replace) => {
    if (panel.hidden || !toggle.checked) return null;
    return send(images, "", (darts) =>
      replace(darts)
        ? " They replace the detected darts: check each one."
        : " The detected darts are kept.",
    );
  });

  toggle.addEventListener("change", () => {
    button.hidden = !toggle.checked;
    clear();
  });
  button.addEventListener("click", () => void ask());
  // The volley the answer was about is gone.
  for (const id of ["#next-volley", "#reopen-volley", "#end-game"]) {
    element(id).addEventListener("click", clear);
  }
  element("#setup").addEventListener("submit", clear);
  api<{ enabled: boolean }>("/vision").then(
    ({ enabled }) => (panel.hidden = !enabled),
    () => {},
  );

  return { draw: (context) => drawReadDarts(context, read), clear };
}
