import { formatGreeting } from "./lib/format.ts";

export const greet = (name: string): string => formatGreeting(name.trim() === "" ? "monde" : name.trim());
