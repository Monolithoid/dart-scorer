/** The list of players on screen: adding, removing and picking who plays. */

import {
  addPlayer,
  findPlayer,
  loadRoster,
  removePlayer,
  saveRoster,
  toggleLineup,
  toggleTeam,
  type Roster,
} from "./roster";
import { MAX_PLAYERS } from "./match";
import { TEAM_NAMES } from "./tug";

export interface RosterPanel {
  /** Switches between picking players one by one and forming two teams. */
  setTeamPlay(on: boolean): void;
  /** The players known and picked. */
  roster(): Roster;
}

function element<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

/** @param changed called after every change of the list or of the picks. */
export function rosterPanel(changed: () => void): RosterPanel {
  const nameInput = element<HTMLInputElement>("#new-player");
  const addButton = element<HTMLButtonElement>("#add-player");
  const list = element<HTMLUListElement>("#roster");
  const emptyNote = element<HTMLParagraphElement>("#no-players");
  const teamsBox = element<HTMLDivElement>("#teams");
  const teamLists = [...teamsBox.querySelectorAll("p")];

  let roster = loadRoster();
  let teamPlay = false;

  function button(text: string, pressed: boolean, press: () => void): HTMLButtonElement {
    const made = document.createElement("button");
    made.type = "button";
    made.textContent = text;
    made.setAttribute("aria-pressed", String(pressed));
    made.addEventListener("click", press);
    return made;
  }

  function row(name: string, index: number): HTMLLIElement {
    const item = document.createElement("li");
    if (teamPlay) {
      const label = document.createElement("span");
      label.textContent = name;
      item.append(label);
      for (const team of [0, 1] as const) {
        const member = roster.teams[team].includes(name);
        const pick = button(team === 0 ? "A" : "B", member, () =>
          update(toggleTeam(roster, name, team), `#roster li:nth-child(${index + 1}) .team-${team === 0 ? "a" : "b"}`),
        );
        pick.className = team === 0 ? "team-a" : "team-b";
        pick.setAttribute("aria-label", `${name} in ${TEAM_NAMES[team]}`);
        item.append(pick);
      }
    } else {
      const turn = roster.lineup.indexOf(name);
      const pick = button(name, turn >= 0, () =>
        update(toggleLineup(roster, name), `#roster li:nth-child(${index + 1}) .pick`),
      );
      pick.className = "pick";
      pick.disabled = turn < 0 && roster.lineup.length >= MAX_PLAYERS;
      // The throwing order, shown by the style sheet.
      if (turn >= 0) pick.dataset.turn = String(turn + 1);
      item.append(pick);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Delete ${name}`);
    remove.addEventListener("click", () => {
      if (confirm(`Delete ${name} from the players?`)) update(removePlayer(roster, name));
    });
    item.append(remove);
    return item;
  }

  function render(): void {
    list.replaceChildren(...roster.players.map(row));
    emptyNote.hidden = roster.players.length > 0;
    teamsBox.hidden = !teamPlay;
    teamLists.forEach((line, team) => {
      line.textContent = roster.teams[team].join(", ") || "Nobody yet";
    });
    changed();
  }

  /** @param focus the control to give the focus back to, the list being rebuilt. */
  function update(next: Roster, focus?: string): void {
    roster = next;
    saveRoster(roster);
    render();
    if (focus) document.querySelector<HTMLElement>(focus)?.focus();
  }

  /** Adds the typed player and picks them, as they were likely added to play. */
  function add(): void {
    const next = addPlayer(roster, nameInput.value);
    const name = findPlayer(next, nameInput.value);
    if (next !== roster && name) {
      update(teamPlay ? next : toggleLineup(next, name));
    }
    nameInput.value = "";
    nameInput.focus();
  }

  addButton.addEventListener("click", add);
  nameInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    // Enter adds the player rather than starting the game.
    event.preventDefault();
    add();
  });

  return {
    setTeamPlay(on) {
      teamPlay = on;
      render();
    },
    roster: () => roster,
  };
}
