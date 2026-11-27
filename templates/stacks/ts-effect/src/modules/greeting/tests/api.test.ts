import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpServer } from "effect/http";
import { HttpApiTest } from "effect/http-api";
import { GreetingApi, NameTooLong } from "../api.ts";
import { GreetingHandlers } from "../server.ts";

// Le vrai pipeline HTTP (encodage, routage, décodage, statut), sans serveur ni réseau.
const makeClient = HttpApiTest.groups(GreetingApi, ["greeting"]);

layer(Layer.mergeAll(GreetingHandlers, HttpServer.layerServices))("GreetingApi", (it) => {
  it.effect("salue par le nom", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const salutation = yield* client.greeting.greet({ query: { name: "Ada" } });
      assert.strictEqual(salutation.message, "Bonjour, Ada !");
    }),
  );

  it.effect("refuse un nom trop long avec une erreur typée", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const error = yield* client.greeting.greet({ query: { name: "x".repeat(41) } }).pipe(Effect.flip);
      assert.instanceOf(error, NameTooLong);
    }),
  );
});
