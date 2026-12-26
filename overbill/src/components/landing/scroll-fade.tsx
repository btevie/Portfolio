/**
 * Melts the grey panel and the hand into the page as you scroll away. At the top of the page it has no height at all,
 * and it grows with the scroll. The browser drives it from the scroll position itself (see .hero-mist in globals.css),
 * so it cannot lag a frame behind and flash the picture's edge.
 */
export function ScrollFade() {
  return <div aria-hidden data-testid="hero-mist" className="hero-mist pointer-events-none absolute right-0 bottom-0 z-30 hidden w-1/2 lg:block" />;
}
