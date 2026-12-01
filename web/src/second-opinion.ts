/**
 * What a vision model reads on the board, shown for comparison with the darts
 * entered: it changes no score. Offered only if the server has a model, and
 * asked only on request.
 */

import { api } from "./api";
import type { Score } from "./board";
import { scoreLabel } from "./games/match";

export interface Reading {
  darts: Score[];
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
  return `LLM reads on the ${time} image: ${seen} (${asked}, ${seconds} s, ${input} + ${output} tokens)`;
}

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

/** @param viewImage the rectified view as a base64 JPEG; null without a camera. */
export async function secondOpinion(viewImage: () => string | null): Promise<void> {
  try {
    if (!(await api<{ enabled: boolean }>("/vision")).enabled) return;
  } catch {
    return;
  }
  const panel = element("#opinion");
  const toggle = element<HTMLInputElement>("#ask-llm-on");
  const button = element<HTMLButtonElement>("#ask-llm");
  const answer = element("#llm-answer");
  /** Bumped when the answer on screen, or awaited, no longer applies. */
  let asked = 0;

  function show(text: string): void {
    answer.textContent = text;
    answer.hidden = !text;
  }

  function clear(): void {
    asked++;
    button.disabled = false;
    show("");
  }

  async function ask(): Promise<void> {
    const image = viewImage();
    if (!image) {
      show("Start and calibrate the camera first.");
      return;
    }
    clear();
    const request = asked;
    button.disabled = true;
    show("Asking the LLM…");
    const time = new Date().toLocaleTimeString("en-GB");
    let text: string;
    try {
      text = describeReading(await api<Reading>("/vision", "POST", { image }), time);
    } catch (error) {
      text = (error as Error).message;
    }
    if (request !== asked) return;
    button.disabled = false;
    show(text);
  }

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
  panel.hidden = false;
}
