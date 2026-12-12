import "../docs/design/tokens.css";
import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app/app.css";
import { App } from "./app/App.tsx";
import { env } from "./config/env.ts";
import { installTelemetry } from "./observability/telemetry.ts";

// Port de télémétrie branché à la racine : sans endpoint configuré, il ne fait rien (AC-1).
installTelemetry({
  endpoint: env.VITE_TELEMETRY_ENDPOINT,
  sampleRate: env.VITE_TELEMETRY_SAMPLE_RATE ?? 1,
  release: env.VITE_APP_RELEASE ?? "dev",
});

document.title = env.VITE_APP_NAME;
const root = document.querySelector("#root");
if (root === null) {
  throw new Error("élément #root absent de index.html");
}
createRoot(root).render(createElement(StrictMode, null, createElement(App)));
