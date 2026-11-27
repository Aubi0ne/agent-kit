import { Effect, Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { GreetingApi, NAME_MAX_LENGTH, NameTooLong } from "./api.ts";
import { greet } from "./index.ts";

// Les handlers du contrat : la logique reste dans `greet`, ici on ne fait que la brancher sur HTTP.
export const GreetingHandlers = HttpApiBuilder.group(GreetingApi, "greeting", (handlers) =>
  Effect.succeed(
    handlers.handleAll({
      greet: ({ query }) =>
        query.name.length > NAME_MAX_LENGTH
          ? Effect.fail(new NameTooLong({ max: NAME_MAX_LENGTH }))
          : Effect.succeed({ message: greet(query.name) }),
    }),
  ),
);

export const GreetingRoutes = HttpApiBuilder.layer(GreetingApi).pipe(Layer.provide(GreetingHandlers));
