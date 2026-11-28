import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";

const root = document.querySelector("#root");
if (root === null) {
  throw new Error("élément #root absent de index.html");
}
createRoot(root).render(createElement(StrictMode, null, createElement(App)));
