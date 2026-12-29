import { Component, type ReactNode } from "react";
import { t } from "../lib/i18n";

/** A fault in one page shows a way out instead of an empty screen. `resetKey` clears it when the person moves on. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string; quiet?: boolean }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(before: { resetKey?: string }) {
    if (this.state.failed && before.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <div className="state-error" role="alert">
        <h1>{t("This page stopped working")}</h1>
        <p>{t("Nothing you had already saved is lost. Try again, or open another page from the menu.")}</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          {t("Try again")}
        </button>
      </div>
    );
  }
}
