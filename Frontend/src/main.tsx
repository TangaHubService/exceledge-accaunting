import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { prepareInstall } from "./lib/install";
import "./styles.css";
import "./styles-customers.css";
import "./styles-settings.css";
import "./styles-manage.css";
import "./styles-suppliers.css";
import "./styles-items.css";
import "./styles-team.css";
import "./styles-coa.css";
import "./styles-lists.css";
import "./styles-tools.css";
import "./styles-txn.css";
import "./styles-reports.css";
import "./styles-shell.css";

prepareInstall();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
