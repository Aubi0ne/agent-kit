#!/usr/bin/env node
/**
 * Relais de la Cage (ADR 0019, AC-4) : écoute 127.0.0.1:3128 et relaie vers le socket Unix du
 * proxy de l'hôte, monté en lecture seule sous /run/egress. C'est la seule porte réseau de la
 * Cage ; l'agent peut le tuer, ce qui ne coupe que lui-même.
 */
const net = require("node:net");

const socket = process.argv[2];
if (typeof socket !== "string" || !socket.startsWith("/")) {
  console.error("relais : chemin de socket Unix attendu en argument");
  process.exit(2);
}

const server = net.createServer((client) => {
  const upstream = net.connect(socket);
  client.setTimeout(30_000, () => client.destroy());
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
  client.pipe(upstream).pipe(client);
});

server.on("error", (error) => {
  console.error(`relais : ${error.message}`);
  process.exit(1);
});
server.listen(3128, "127.0.0.1", () => console.error(`relais prêt : 127.0.0.1:3128 -> ${socket}`));
