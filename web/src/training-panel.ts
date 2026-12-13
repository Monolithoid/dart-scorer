/** The training of the home-made model, for administrators: pace, parameters, runs. */

import { api } from "./api";

export interface Params {
  [name: string]: number | boolean;
}

export interface Test {
  f1: number;
  precision: number;
  recall: number;
  error_mm: number | null;
  samples: number;
}

export interface Run {
  id: string;
  kind: "scratch" | "reinforce";
  trigger: string;
  status: "queued" | "running" | "done" | "failed" | "stopped" | "interrupted";
  error?: string;
  epoch?: number;
  epochs?: number;
  losses?: number[];
  result?: { test: Test | null; seconds: number };
}

export interface State {
  settings: { params: Params; every: number };
  defaults: Params;
  volleys: number;
  test_volleys: number;
  new_volleys: number;
  running: Run | null;
  runs: Run[];
  published: string | null;
  /** The run in use, even when it is no longer among the latest. */
  model: Run | null;
}

interface Field {
  key: string;
  label: string;
  step?: number;
  hint: string;
}

/** The parameters of the network, in the order of the page. */
export const FIELDS: Field[] = [
  { key: "input_size", label: "Image size", step: 32, hint: "Pixels per side, multiple of 32. Larger sees finer and is slower." },
  { key: "epochs", label: "Epochs from zero", step: 1, hint: "Passes over the volleys when starting again." },
  { key: "reinforce_epochs", label: "Epochs to reinforce", step: 1, hint: "Passes over the volleys when improving the model in use." },
  { key: "freeze_epochs", label: "Frozen epochs", step: 1, hint: "At the start, only the new layers learn." },
  { key: "batch_size", label: "Batch size", step: 1, hint: "Images learned at once." },
  { key: "learning_rate", label: "Learning rate", step: 0.0001, hint: "Too high and it forgets, too low and it barely learns." },
  { key: "backbone_factor", label: "Pretrained part rate", step: 0.05, hint: "Its learning rate, as a share of the above." },
  { key: "weight_decay", label: "Weight decay", step: 0.0001, hint: "Keeps the weights small." },
  { key: "sigma", label: "Spot width", step: 0.1, hint: "Size of the spot to find at each tip, in cells." },
  { key: "shift", label: "Shift (augmentation)", step: 1, hint: "Largest random shift of the image, in pixels. 0 for none." },
  { key: "color", label: "Light change (augmentation)", step: 0.05, hint: "Largest random change of brightness and contrast." },
  { key: "threshold", label: "Detection threshold", step: 0.05, hint: "Confidence from which a spot is a tip." },
  { key: "tolerance_mm", label: "Tolerance (mm)", step: 0.5, hint: "A tip is right within this distance, for the comparison." },
  { key: "threads", label: "Processor threads", step: 1, hint: "The others stay for the site." },
  { key: "seed", label: "Random seed", step: 1, hint: "Same seed, same shuffling." },
];

/** "flip" is the only parameter that is a switch. */
const FLAG = "flip";

export function describeRun(run: Run): string {
  const kind = run.kind === "scratch" ? "from zero" : "reinforcement";
  if (run.status === "queued") return `${kind}, waiting for the training container`;
  if (run.status === "running") return `${kind}, epoch ${run.epoch ?? 0}/${run.epochs ?? "?"}`;
  if (run.status === "failed" || run.status === "interrupted") return `${kind}, ${run.status}: ${run.error ?? ""}`;
  return `${kind}, ${run.status}`;
}

export function describeTest(test: Test | null | undefined): string {
  if (!test || !test.samples) return "no test";
  const error = test.error_mm === null ? "–" : `${test.error_mm.toFixed(1)} mm`;
  return `F1 ${(test.f1 * 100).toFixed(1)} %, recall ${(test.recall * 100).toFixed(0)} %, error ${error}`;
}

export function trainingPanel(): void {
  const root = document.querySelector<HTMLElement>("#tab-training")!;
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const status = find<HTMLParagraphElement>("#training-status");
  const params = find<HTMLElement>("#training-params");
  let state: State | null = null;
  /** The only timer that follows a run in progress. */
  let timer: number | undefined;

  function say(text: string): void {
    status.textContent = text;
    status.hidden = !text;
  }

  function line(text: string): HTMLLIElement {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  }

  function buildParams(): void {
    params.replaceChildren(
      ...FIELDS.map((field) => {
        const label = document.createElement("label");
        label.className = "param";
        const name = document.createElement("span");
        name.textContent = field.label;
        const input = document.createElement("input");
        input.type = "number";
        input.name = field.key;
        input.step = String(field.step ?? 1);
        input.required = true;
        const hint = document.createElement("small");
        hint.textContent = field.hint;
        label.append(name, input, hint);
        return label;
      }),
    );
    const flip = document.createElement("label");
    flip.className = "check";
    flip.innerHTML = `<input type="checkbox" name="${FLAG}" /> Mirror the images (augmentation)`;
    params.append(flip);
  }

  function fillParams(values: Params): void {
    for (const input of params.querySelectorAll<HTMLInputElement>("input")) {
      if (input.type === "checkbox") input.checked = Boolean(values[input.name]);
      else input.value = String(values[input.name]);
    }
  }

  function readParams(): Params {
    const values: Params = {};
    for (const input of params.querySelectorAll<HTMLInputElement>("input")) {
      values[input.name] = input.type === "checkbox" ? input.checked : Number(input.value);
    }
    return values;
  }

  function runRow(run: Run, published: boolean): HTMLLIElement {
    const item = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = `${run.id} · ${describeRun(run)} · ${describeTest(run.result?.test)}`;
    item.append(text);
    if (published) {
      const tag = document.createElement("small");
      tag.textContent = "In use";
      item.append(tag);
    } else if (run.status === "done") {
      const use = document.createElement("button");
      use.type = "button";
      use.textContent = "Use";
      use.addEventListener("click", () => {
        if (confirm(`Use the model of the run ${run.id}?`)) void call("/training/publish", { run: run.id });
      });
      item.append(use);
    }
    return item;
  }

  function show(next: State, keepForm = false): void {
    state = next;
    const { running } = next;
    find("#training-volleys").textContent =
      `${next.volleys} volleys to learn from, ${next.test_volleys} kept for the test, ${next.new_volleys} new since the last run.`;
    find("#training-running").textContent = running
      ? `Running: ${describeRun(running)}${running.losses?.length ? `, loss ${running.losses.at(-1)}` : ""}`
      : "No run going on.";
    const used = next.model;
    find("#training-published").textContent = used
      ? `In use: ${used.id}, ${describeTest(used.result?.test)}.`
      : "No model in use yet: the site keeps to the detection without the model.";
    // What is being typed is not overwritten by the next look at the server.
    if (!keepForm) {
      find<HTMLInputElement>("#training-every").value = String(next.settings.every);
      fillParams(next.settings.params);
    }
    find<HTMLButtonElement>("#training-reinforce").disabled = Boolean(running) || !next.published;
    find<HTMLButtonElement>("#training-scratch").disabled = Boolean(running);
    find<HTMLButtonElement>("#training-stop").disabled = !running;
    find("#training-runs").replaceChildren(...next.runs.map((run) => runRow(run, run.id === next.published)));
    if (!next.runs.length) find("#training-runs").replaceChildren(line("No run yet."));
    // Follows a run in progress.
    window.clearTimeout(timer);
    if (running) timer = window.setTimeout(() => void refresh(true), 5000);
  }

  async function call(
    path: string,
    body?: unknown,
    method = body === undefined ? "GET" : "POST",
    keepForm = true,
  ): Promise<void> {
    try {
      show(await api<State>(path, method, body), keepForm);
      say("");
    } catch (error) {
      say((error as Error).message);
    }
  }

  async function refresh(keepForm: boolean): Promise<void> {
    // Another section may be on screen: no need to ask.
    if (root.hidden) {
      window.clearTimeout(timer);
      if (state?.running) timer = window.setTimeout(() => void refresh(true), 5000);
      return;
    }
    try {
      show(await api<State>("/training"), keepForm);
    } catch (error) {
      say((error as Error).message);
    }
  }

  const settings = () => ({
    every: Number(find<HTMLInputElement>("#training-every").value),
    params: readParams(),
  });

  buildParams();
  find("#training-form").addEventListener("submit", (event) => {
    event.preventDefault();
    void call("/training/settings", settings(), "PUT", false).then(() => say("Saved."));
  });
  find("#training-defaults").addEventListener("click", () => {
    if (state) fillParams(state.defaults);
  });
  find("#training-reinforce").addEventListener("click", () => void call("/training/runs", { kind: "reinforce" }));
  find("#training-scratch").addEventListener("click", () => {
    const sure = confirm(
      "Start again from zero?\n\nThe network goes back to its pretrained weights and learns again from all the volleys. The model in use stays until the new one is published; every earlier model is kept.",
    );
    if (sure) void call("/training/runs", { kind: "scratch" });
  });
  find("#training-stop").addEventListener("click", () => void call("/training/stop", {}));
  window.addEventListener("hashchange", () => {
    if (location.hash === "#training") void refresh(false);
  });
  void refresh(false);
}
