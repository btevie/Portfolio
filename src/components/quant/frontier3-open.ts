/** How the command palette asks for the level-3 card, whether or not it is on screen yet. */
export const OPEN_FRONTIER3 = "overbill-frontier3";
let pending = false;
export function openFrontier3() { pending = true; window.dispatchEvent(new Event(OPEN_FRONTIER3)); }
export function consumeFrontier3() { const was = pending; pending = false; return was; }
