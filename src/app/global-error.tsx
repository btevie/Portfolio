"use client";

/** Fallback when the root layout itself fails (it replaces the layout, so it brings its own <html>). Plain styles, no app code. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#020617", color: "#f8fafc", minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24, textAlign: "center" }}>
        <div role="alert" style={{ maxWidth: 440 }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong</h1>
          <p style={{ opacity: 0.8, lineHeight: 1.5 }}>Overbill could not load. Your data is still saved on this device. Try again, or reload the page.</p>
          <button type="button" onClick={() => reset()} style={{ minHeight: 44, minWidth: 44, padding: "0 20px", borderRadius: 8, border: 0, background: "#f8fafc", color: "#020617", fontSize: 16, cursor: "pointer" }}>Try again</button>
        </div>
      </body>
    </html>
  );
}
