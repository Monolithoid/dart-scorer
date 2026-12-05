/**
 * Learning mode on screen: a wide frame around the page, large instructions,
 * sounds and an effect on the board, readable from the throwing line.
 */

import type { Cue } from "./guide";
import { VIEW_SIZE } from "./view";

const KEY = "dart-scorer.learning";
/** Length of the effect that opens a throw, in milliseconds. */
const OPENING_MS = 1500;
const GREEN = "31, 146, 84";

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

export interface Learning {
  on(): boolean;
  /** Shows what the thrower is to do. */
  show(cue: Cue): void;
  /** Sounds that a dart was taken. */
  taken(): void;
  /** Draws the effect on the board view, under the darts. */
  draw(context: CanvasRenderingContext2D): void;
}

/**
 * @param changed called when the mode is switched, told whether that switched
 *   the auto detection too.
 * @param redraw repaints the board view at once.
 */
export function learning(
  changed: (detectionSwitched: boolean) => void,
  redraw: () => void,
): Learning {
  const panel = element("#learning");
  const toggle = element<HTMLInputElement>("#learning-on");
  const frame = element("#guide-frame");
  const line = element("#guide");
  const locked = [
    element<HTMLInputElement>("#auto-detect"),
    element<HTMLInputElement>("#record-on"),
  ];
  /** What the locked boxes held before the mode took them. */
  let before: boolean[] = [];
  let audio: AudioContext | null = null;
  /** Dart number being asked for; null when waiting. */
  let asking: number | null = null;
  let opened = 0;
  let animating = false;

  const on = () => !panel.hidden && toggle.checked;

  /** Browsers allow sound only after a gesture of the user. */
  function wake(): void {
    if (!on()) return;
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  }

  function beep(frequencies: number[]): void {
    if (!audio || audio.state !== "running" || line.offsetParent === null) return;
    frequencies.forEach((frequency, i) => {
      const start = audio!.currentTime + 0.16 * i;
      const tone = audio!.createOscillator();
      const volume = audio!.createGain();
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.3, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.15);
      tone.connect(volume).connect(audio!.destination);
      tone.start(start);
      tone.stop(start + 0.15);
    });
  }

  function animate(): void {
    redraw();
    animating = asking !== null && performance.now() - opened < OPENING_MS;
    if (animating) requestAnimationFrame(animate);
  }

  function apply(): void {
    const active = on();
    if (active) before = locked.map((box) => box.checked);
    locked.forEach((box, i) => {
      box.disabled = active;
      box.checked = active || (before[i] ?? box.checked);
    });
    frame.hidden = line.hidden = !active;
    asking = null;
  }

  try {
    toggle.checked = localStorage.getItem(KEY) === "1";
  } catch {
    // Storage disabled: off until checked.
  }
  apply();
  toggle.addEventListener("change", () => {
    try {
      localStorage.setItem(KEY, toggle.checked ? "1" : "");
    } catch {
      // Storage disabled: forgotten when the page is closed.
    }
    const detecting = locked[0].checked;
    apply();
    wake();
    changed(locked[0].checked !== detecting);
  });
  for (const type of ["pointerdown", "keydown"] as const) document.addEventListener(type, wake);

  return {
    on,
    show({ throw: number, text }) {
      if (!on()) return;
      if (line.textContent !== text) line.textContent = text;
      frame.classList.toggle("ready", number !== null);
      line.classList.toggle("ready", number !== null);
      if (number === asking) return;
      asking = number;
      if (number === null) return;
      opened = performance.now();
      beep([880, 1320]);
      if (!animating) animate();
    },
    taken() {
      if (on()) beep([440]);
    },
    draw(context) {
      if (!on() || asking === null) return;
      const progress = Math.min(1, (performance.now() - opened) / OPENING_MS);
      const opening = progress < 1;
      const middle = VIEW_SIZE / 2;
      context.save();
      if (opening) {
        // A green ring closing from the rim of the view to its centre.
        const inner = middle * Math.max(0, 1 - 1.5 * progress);
        context.fillStyle = `rgba(${GREEN}, 0.6)`;
        context.beginPath();
        context.arc(middle, middle, middle, 0, 2 * Math.PI);
        context.arc(middle, middle, inner, 0, 2 * Math.PI, true);
        context.fill();
      }
      context.globalAlpha = opening ? 1 : 0.25;
      context.fillStyle = "#fff";
      context.font = `bold ${VIEW_SIZE * 0.6}px sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(String(asking), middle, middle);
      context.restore();
    },
  };
}
