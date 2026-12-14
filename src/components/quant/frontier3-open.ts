/** How the command palette asks for the level-3 card, whether or not it is on screen yet. */
export const OPEN_FRONTIER3 = "overbill-frontier3";
/** The ask stays valid for a few seconds: the palette may also move to another bill, which mounts a fresh card that has missed the event. */
const WINDOW_MS = 4000;
let askedAt = 0;
export function openFrontier3() { askedAt = Date.now(); window.dispatchEvent(new Event(OPEN_FRONTIER3)); }
export function consumeFrontier3() { return Date.now() - askedAt < WINDOW_MS; }
