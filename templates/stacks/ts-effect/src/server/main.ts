import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import { createServer } from "node:http";
import { GreetingRoutes } from "../modules/greeting/server.ts";

// Point d'entrée du serveur : les routes du contrat sur Node. Tout le câblage tient en un Layer.
const port = Number(process.env["PORT"] ?? "3001");

const Server = HttpRouter.serve(GreetingRoutes).pipe(
  Layer.provide(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" })),
);

Layer.launch(Server).pipe(NodeRuntime.runMain);
