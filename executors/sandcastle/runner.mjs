#!/usr/bin/env node
/**
 * Entrée de l'Exécuteur (ADR 0019) : requête JSON sur stdin, réponse JSON sur la dernière ligne
 * de stdout. `just check` n'importe jamais ce fichier ; il vit sur l'hôte avec Sandcastle installé.
 */
import { main } from "./lib/runner.mjs";
import { createSandcastle } from "./lib/sandcastle-driver.mjs";

process.exitCode = await main({ deps: { createSandbox: createSandcastle } });
