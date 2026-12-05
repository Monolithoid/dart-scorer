/** What the thrower is told, from the state of the game and of the detection. */

import type { DetectorState } from "./detection/detector";
import { DARTS_PER_VOLLEY } from "./games/match";

export interface Situation {
  /** The camera is running and calibrated. */
  calibrated: boolean;
  /** Sectors are being drafted: there is no volley yet. */
  drafting: boolean;
  over: boolean;
  /** Whether the volley takes another dart. */
  canAdd: boolean;
  /** Darts in the current volley. */
  darts: number;
  detector: DetectorState;
  /** A dart was entered a moment ago. */
  justTaken: boolean;
  /** The vision model is reading the volley. */
  reading: boolean;
  /** Something moved since the last dart was entered, and nothing came of it. */
  unseen: boolean;
}

export interface Cue {
  /** The number of the dart to throw; null when nothing is to be thrown. */
  throw: number | null;
  text: string;
}

const wait = (text: string): Cue => ({ throw: null, text });

export function cue(situation: Situation): Cue {
  const { detector, darts } = situation;
  if (situation.over) return wait("Game over");
  if (situation.drafting) return wait("Draw the sectors first");
  if (!situation.calibrated) return wait("Start and calibrate the camera");
  if (detector === "unset") return wait("Take the darts out, then press “Board is empty”");
  if (detector === "clearing") return wait("Remove the darts");
  if (detector === "blocked") return wait("Detection blocked: clear the view");
  if (detector === "starting") return wait("Wait");
  if (situation.justTaken) return wait("Wait");
  if (situation.reading) return wait("The LLM is reading the volley…");
  if (!situation.canAdd || darts >= DARTS_PER_VOLLEY) return wait("Check the volley");
  if (detector === "moving") return wait("Wait");
  const next = darts + 1;
  const hint = situation.unseen
    ? " · Nothing seen: if you threw it, press Miss (M) or touch the board where it is"
    : "";
  return { throw: next, text: `Throw dart ${next}${hint}` };
}
