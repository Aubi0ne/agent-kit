/**
 * Code de sortie réservé d'une preuve bloquée par l'environnement (sysexits.h `EX_UNAVAILABLE` :
 * service indisponible). `just verify` le rend quand un prérequis manque (Docker, Sandcastle,
 * navigateur) ; le harnais le classe `env` et route vers l'humain, jamais vers une correction de
 * code (ADR 0023).
 */
export const VERIFY_ENV_EXIT_CODE = 69;
