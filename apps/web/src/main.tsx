import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/barlow-condensed/800.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
// Cute theme only: @font-face files download lazily, so Classic/Dark never fetch Nunito.
import "@fontsource/nunito/400.css";
import "@fontsource/nunito/600.css";
import "@fontsource/nunito/700.css";
import "@fontsource/nunito/800.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { AppReadySignal } from "./components/AppReadySignal.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";
import { installGlobalErrorHandlers } from "./lib/client-errors.js";
import "./styles.css";
import "./modern.css";

installGlobalErrorHandlers();

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
        <AppReadySignal />
      </ErrorBoundary>
    </StrictMode>,
  );
}
