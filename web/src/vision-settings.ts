/** The model of the LLM second opinion, chosen by an administrator. */

import { api } from "./api";

interface VisionSettings {
  model: string;
  /** Empty leaves the effort to the model. */
  effort: string;
  /** Whether the server has a key for the vision API. */
  enabled: boolean;
  models: string[];
  efforts: string[];
}

export async function visionSettings(): Promise<void> {
  const model = document.querySelector<HTMLSelectElement>("#vision-model")!;
  const effort = document.querySelector<HTMLSelectElement>("#vision-effort")!;
  const status = document.querySelector<HTMLParagraphElement>("#vision-status")!;
  /** What the server last said it uses. */
  let current: VisionSettings | null = null;

  function say(text: string): void {
    status.textContent = text;
    status.hidden = !text;
  }

  function fill(select: HTMLSelectElement, values: string[], chosen: string): void {
    select.replaceChildren(...values.map((value) => new Option(value || "Model default", value)));
    select.value = chosen;
  }

  function show(settings: VisionSettings): void {
    current = settings;
    fill(model, settings.models, settings.model);
    fill(effort, settings.efforts, settings.effort);
    say(settings.enabled ? "" : "No API key on the server: the second opinion is off.");
  }

  function lock(locked: boolean): void {
    model.disabled = effort.disabled = locked;
  }

  async function save(): Promise<void> {
    const chosen = { model: model.value, effort: effort.value };
    lock(true);
    try {
      show(await api<VisionSettings>("/admin/vision", "PUT", chosen));
      if (current!.enabled) say("Saved: used from the next question on.");
    } catch (error) {
      // Back to what is in use.
      show(current!);
      say((error as Error).message);
    }
    lock(false);
  }

  model.addEventListener("change", () => void save());
  effort.addEventListener("change", () => void save());
  try {
    show(await api<VisionSettings>("/admin/vision"));
    lock(false);
  } catch (error) {
    say((error as Error).message);
  }
}
