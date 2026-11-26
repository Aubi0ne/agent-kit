import { greet } from "./modules/greeting/index.ts";

process.stdout.write(`${greet(process.argv[2] ?? "")}\n`);
