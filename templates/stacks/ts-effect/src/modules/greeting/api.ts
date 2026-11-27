import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

// Le contrat HTTP, sans implémentation : le serveur le sert (server.ts), le navigateur en dérive un
// client typé (client.ts). Une erreur du contrat est typée des deux côtés, avec son statut HTTP.
export const NAME_MAX_LENGTH = 40;

export class NameTooLong extends Schema.TaggedError<NameTooLong>()(
  "NameTooLong",
  { max: Schema.Number },
  { httpApiStatus: 422 },
) {}

export const Salutation = Schema.Struct({ message: Schema.String });
export type Salutation = typeof Salutation.Type;

export class GreetingApi extends HttpApi.make("greeting").add(
  HttpApiGroup.make("greeting").add(
    HttpApiEndpoint.get("greet", "/api/greeting", {
      query: { name: Schema.String },
      success: Salutation,
      error: NameTooLong,
    }),
  ),
) {}
