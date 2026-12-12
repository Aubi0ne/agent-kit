import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { env } from "./config/env.ts";

document.title = env.VITE_APP_NAME;
const root = document.querySelector("#root");
if (root === null) {
  throw new Error("élément #root absent de index.html");
}
createRoot(root).render(createElement(StrictMode, null, createElement(App)));
