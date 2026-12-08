// Canary : hors d'un générateur Effect, `new Date()` doit être rejeté par le diagnostic `globalDate`.
export const now = (): Date => new Date();
