"use client";

const btn = { minHeight: 44, minWidth: 44, padding: "0 20px", borderRadius: 999, fontSize: 16, cursor: "pointer" } as const;

/** Fallback when the root layout itself fails (it replaces the layout, so it brings its own <html>). Plain styles, no app code. */
export default function GlobalError({ reset, retry, error }: { error: Error & { digest?: string }; reset: () => void; retry?: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#020617", color: "#f8fafc", minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
        <div role="alert" style={{ maxWidth: 440 }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong</h1>
          <p style={{ opacity: 0.8, lineHeight: 1.5 }}>Overbill could not load. Nothing has been deleted. Try again, or reload the page.</p>
          {error?.digest && <p style={{ opacity: 0.6, fontSize: 13 }}>Reference: {error.digest}</p>}
          <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
            <button type="button" onClick={() => (retry ?? reset)()} style={{ ...btn, border: 0, background: "#f8fafc", color: "#020617" }}>Try again</button>
            <button type="button" onClick={() => window.location.reload()} style={{ ...btn, border: "1px solid #64748b", background: "transparent", color: "#f8fafc" }}>Reload</button>
          </div>
          <p style={{ marginTop: 20 }}><a href="/help" style={{ color: "#f8fafc" }}>Get help</a></p>
        </div>
      </body>
    </html>
  );
}
