/** The sections of the page, one on screen at a time, named by the URL hash. */

export const TABS = ["camera", "players", "game", "admin", "training"] as const;
export type Tab = (typeof TABS)[number];

function link(tab: Tab): HTMLElement {
  return document.querySelector<HTMLElement>(`nav [data-tab="${tab}"]`)!;
}

export function showTab(tab: Tab): void {
  location.hash = tab;
}

/**
 * @param initial section shown when the URL names none.
 * @param changed told which section is on screen, now and after every change.
 */
export function startTabs(initial: Tab, changed: (tab: Tab) => void): void {
  let shown = initial;
  const show = () => {
    // A section whose link is hidden is not for this user.
    const named = TABS.find((tab) => location.hash === `#${tab}` && !link(tab).hidden);
    shown = named ?? shown;
    for (const tab of TABS) {
      document.querySelector<HTMLElement>(`#tab-${tab}`)!.hidden = tab !== shown;
      if (tab === shown) link(tab).setAttribute("aria-current", "page");
      else link(tab).removeAttribute("aria-current");
    }
    changed(shown);
  };
  window.addEventListener("hashchange", show);
  show();
}
