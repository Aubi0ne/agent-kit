// Annuaire : un service externe d'exemple (STD-037). Le port est l'interface publique ; l'adaptateur
// HTTP parle au vrai service, le fake le remplace partout ailleurs. Une même suite de contrat
// (tests/directory.contract.ts) les vérifie tous les deux. L'identifiant est un type marqué produit
// par le parse (user-id.ts) ; la réponse HTTP est lue par un schéma zod (http.ts, ADR du kit 0030).
export type { Directory } from "./port.ts";
export { httpDirectory, DirectoryResponseError } from "./http.ts";
export { fakeDirectory } from "./fake.ts";
export { parseUserId, userIdSchema, InvalidUserIdError } from "./user-id.ts";
export type { UserId } from "./user-id.ts";
