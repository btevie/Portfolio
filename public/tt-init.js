/* Trusted Types default policy. The page's CSP says `require-trusted-types-for 'script'`, so any string reaching an HTML, script or script-URL sink goes through here.
   Overbill's own code has no such sinks. This only lets same-origin script URLs through (the framework loads its own chunks), and refuses the rest. */
(function () {
  if (!window.trustedTypes || !window.trustedTypes.createPolicy) return;
  try {
    window.trustedTypes.createPolicy("default", {
      createHTML: function (s) { return String(s).replace(/</g, "&lt;"); }, // never markup
      createScript: function () { throw new TypeError("Script from a string is blocked."); },
      createScriptURL: function (u) {
        var url = new URL(u, location.href);
        if (url.origin !== location.origin) throw new TypeError("Cross-origin script blocked: " + url.origin);
        return url.href;
      },
    });
  } catch { /* already defined */ }
})();
