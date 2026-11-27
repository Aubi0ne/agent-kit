import { Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { GetGreeting, GreetingClient } from "./client.ts";

// Architecture Elm : un Model (ce que l'utilisateur a fait), des messages (des faits, au passé),
// un `update` pur et une `view`. Les données chargées vivent dans `queries`, pas dans le Model.
export const GreetingMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
});

const GreetingNoDeps = Html.component({
  name: "Greeting",
  model: Schema.Struct({ name: Schema.String }),
  message: GreetingMessage,
  queries: {
    greeting: { query: GetGreeting, debounce: "200 millis", args: ({ model }) => ({ name: model.name }) },
  },
}).make({
  init: () => ({ name: "" }),
  // Un enregistrement exhaustif : un message ajouté au Schema ne compile pas tant qu'il n'est pas traité.
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
  },
  view: (h, model) =>
    h.main(
      h.label.children(
        "Votre nom",
        h.input.value(model.name).on("input", ({ value }) => GreetingMessage.UpdatedName({ value })),
      ),
      AsyncResult.matchWithError(h.queries.greeting, {
        onInitial: () => h.p("…"),
        onError: (error) => h.p.attr("role", "alert").children(`Nom trop long (${error.max} caractères au plus).`),
        onDefect: () => h.p.attr("role", "alert").children("Le serveur ne répond pas."),
        onSuccess: ({ value }) => h.h1(value.message),
      }),
    ),
});

// Le composant fournit ses Layers de domaine ; le point d'entrée ne fournit que la plateforme (HttpClient).
export const Greeting = GreetingNoDeps.pipe(
  Component.provide(GetGreeting.layer.pipe(Layer.provide(GreetingClient.layerHttp))),
);
