// Annuaire : un service externe d'exemple (STD-037). Le port est l'interface publique ; l'adaptateur
// HTTP parle au vrai service, le fake le remplace partout ailleurs. Une même suite de contrat
// (tests/directory.contract.ts) les vérifie tous les deux.
export type { Directory } from "./port.ts";
export { httpDirectory } from "./http.ts";
export { fakeDirectory } from "./fake.ts";
