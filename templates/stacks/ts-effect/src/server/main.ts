import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Config, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { createServer } from "node:http";
import { GreetingRoutes } from "../modules/greeting/server.ts";

// Point d'entrée du serveur : les routes du contrat sur Node. Tout le câblage tient en un Layer.
// PORT est lu et validé par Config : absent ou vide, 3001 ; invalide (texte, hors plage), arrêt.
const Server = HttpRouter.serve(GreetingRoutes).pipe(
  Layer.provide(
    NodeHttpServer.layerConfig(createServer, {
      port: Config.Port("PORT").pipe(Config.withDefault(3001)),
      host: Config.succeed("127.0.0.1"),
    }),
  ),
);

Layer.launch(Server).pipe(NodeRuntime.runMain);
