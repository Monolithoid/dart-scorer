/** Starts the app once an allowed account is signed in. */

import { adminPanel } from "./admin-panel";
import { session, signOut } from "./session";
import { visionSettings } from "./vision-settings";

function element(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector)!;
}

element("#retry").addEventListener("click", () => location.reload());

async function start(): Promise<void> {
  const user = await session();
  element("#user").textContent = user.email;
  element("#sign-out").addEventListener("click", () => {
    signOut().catch((error: Error) => alert(`Sign out failed: ${error.message}`));
  });
  element('nav [data-tab="admin"]').hidden = !user.admin;
  element("#account").hidden = element("nav").hidden = element("main").hidden = false;
  if (user.admin) {
    adminPanel();
    // Only the volleys of administrators are recorded.
    element("#recording").hidden = element("#learning").hidden = false;
    void visionSettings();
  }
  // The app starts when its module is loaded.
  await import("./main");
}

void start();
