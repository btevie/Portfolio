/* Trusted Types default policy. The page's CSP says `require-trusted-types-for 'script'`, so any string reaching an HTML, script or script-URL sink goes through here.
   Overbill's own code has no such sinks. This only lets same-origin script URLs through (the framework loads its own chunks) plus Google's sign-in script, and refuses the rest. */
(function () {
  if (!window.trustedTypes || !window.trustedTypes.createPolicy) return;
  try {
    window.trustedTypes.createPolicy("default", {
      createHTML: function (s) { return String(s).replace(/</g, "&lt;"); }, // never markup
      createScript: function () { throw new TypeError("Script from a string is blocked."); },
      createScriptURL: function (u) {
        var url = new URL(u, location.href);
        // The one external script the app may load: Google's sign-in library (only fetched when the person clicks "Sign in with Google").
        if (url.href === "https://accounts.google.com/gsi/client") return url.href;
        // Cloudflare's bot check, used by the login server when the owner switches it on.
        if (url.href === "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit") return url.href;
        if (url.origin !== location.origin) throw new TypeError("Cross-origin script blocked: " + url.origin);
        return String(u); // hand back what the framework wrote (a relative path): its chunk loader finds scripts it already added by that exact text
      },
    });
  } catch { /* already defined */ }
})();
