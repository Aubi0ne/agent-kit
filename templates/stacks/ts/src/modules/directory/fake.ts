import type { Directory } from "./port.ts";

/** Le seul fake de l'annuaire (STD-037) : en mémoire, vérifié par la même suite de contrat que le réel. */
export const fakeDirectory = (users: Readonly<Record<string, string>>): Directory => ({
  displayName: (id) => Promise.resolve(Object.hasOwn(users, id) ? users[id] : undefined),
});
