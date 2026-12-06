/** JS smooth scrolling ignores the CSS reduced-motion rule, so every scripted scroll asks here. */
export const scrollBehavior = (): ScrollBehavior => (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
