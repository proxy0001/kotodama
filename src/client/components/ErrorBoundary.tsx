import { Component, type ReactNode } from "react";

/**
 * One broken card must never blank the whole app (prod incident 11/30: a half-streamed card crashed the
 * render, which aborted the stream and left the broken card in history → blank page on every load).
 */
export class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  componentDidCatch(error: unknown) {
    console.error("[card render]", error);
  }
  render() {
    if (this.state.error)
      return this.props.fallback ?? <div className="my-2 rounded-xl border border-dashed border-line px-3 py-2 text-sm text-muted">這張卡片顯示不出來，先略過</div>;
    return this.props.children;
  }
}
