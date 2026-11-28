import { Query } from "@effect/ui";
import { Context, Effect, Layer, Schema } from "effect";
import type { HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { GreetingApi, NameTooLong, Salutation } from "./api.ts";

// Toute l'I/O du navigateur passe par ce service, dérivé du contrat : aucune URL ni JSON écrits à la
// main. Pour tester sans réseau : fournir un autre Layer de GreetingClient à GetGreeting.layer, ou un
// HttpClient factice au composant (qui fige layerHttp) ; la Scene, elle, pilote l'état de la Query.
export class GreetingClient extends Context.Service<
  GreetingClient,
  { greet(name: string): Effect.Effect<Salutation, NameTooLong> }
>()("greeting/GreetingClient") {
  static readonly layerHttp: Layer.Layer<GreetingClient, never, HttpClient.HttpClient> = Layer.effect(
    GreetingClient,
    Effect.gen(function* () {
      const client = yield* HttpApiClient.make(GreetingApi);
      return GreetingClient.of({
        // Seule l'erreur du contrat est attendue ; une panne réseau est un défaut.
        greet: (name) =>
          client.greeting
            .greet({ query: { name } })
            .pipe(Effect.catchTags({ HttpClientError: Effect.die, SchemaError: Effect.die })),
      });
    }),
  );
}

// Une requête Effect UI : le runtime la met en cache, la relance quand ses arguments changent, et
// range son résultat à côté du Model (jamais dedans).
export class GetGreeting extends Query.Service<GetGreeting>()("greeting/GetGreeting", {
  args: { name: Schema.String },
  success: Salutation,
  error: NameTooLong,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* GreetingClient;
      return ({ name }) => client.greet(name);
    }),
  );
}
