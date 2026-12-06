"use client";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { logEvent } from "@/lib/diagnostics";

/** Keeps one broken view or panel from taking the rest of the screen with it. Saved data is never touched here. */
export class ErrorBoundary extends Component<{ label: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, _info: ErrorInfo) { logEvent("error", `${this.props.label} failed to show: ${error.message}`); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="rounded-xl bg-card p-4 text-sm ring-1 ring-border">
        <p className="font-semibold">{this.props.label} could not be shown</p>
        <p className="mt-1 text-muted-foreground">Your saved data has not been changed.</p>
        <button type="button" onClick={() => this.setState({ failed: false })} className="mt-2 min-h-11 cursor-pointer font-semibold underline underline-offset-2">Try again</button>
      </div>
    );
  }
}
