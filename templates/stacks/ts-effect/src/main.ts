import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Greeting } from "./modules/greeting/Greeting.ts";

// Point d'entrée du navigateur : il ne fournit que la plateforme, le client HTTP de `fetch`.
const root = document.querySelector("#app");
if (root === null) {
  throw new Error("élément #app absent de index.html");
}
const Main = BrowserHost.mount(Greeting, {}, root).pipe(Layer.provide(FetchHttpClient.layer));

Layer.launch(Main).pipe(Effect.runFork);
