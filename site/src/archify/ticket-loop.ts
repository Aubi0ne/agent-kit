// Table typée de la boucle d'un ticket : source unique des six étapes de l'island et des libellés
// de bornes du schéma archify (`ticket-loop.lifecycle.json`). Elle vit côté site pour qu'aucun
// fichier de `harness/` ne dépende de T3 ni de l'outillage du site (INV-01).
// Les valeurs des bornes sont comparées aux constantes du code par
// `site/tests/archify-ticket-loop.test.mjs` : toute dérive casse le test, puis
// `site/scripts/archify.mjs --write` régénère le JSON.

export type LoopBoundConstant = "MAX_GATE_FIXES" | "MAX_VERIFY_SENDS" | "MAX_REVIEW_ROUNDS";

export interface LoopBound {
  readonly constant: LoopBoundConstant;
  readonly max: number;
  readonly unit: string;
}

export interface TicketLoopStep {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly states: readonly string[];
  readonly bound: LoopBound | null;
}

export const TICKET_LOOP_STATES = [
  { id: "ticket", label: "Ticket prêt" },
  { id: "implement", label: "Implement" },
  { id: "gate", label: "Gate" },
  { id: "gate-fix", label: "Correction gate" },
  { id: "verify", label: "Verify" },
  { id: "review", label: "Review" },
  { id: "pr", label: "PR prête ou brouillon" },
  { id: "saved", label: "Branche sauvée" },
] as const satisfies readonly { readonly id: string; readonly label: string }[];

export const TICKET_LOOP_TRANSITIONS = [
  { from: "ticket", to: "implement", label: "dispatch" },
  { from: "implement", to: "gate", label: "code prêt" },
  { from: "gate", to: "gate-fix", label: "rouge" },
  { from: "gate-fix", to: "gate", label: "rejoue" },
  { from: "gate", to: "verify", label: "vert" },
  { from: "verify", to: "review", label: "verdict accepté" },
  { from: "review", to: "pr", label: "aucun blocker" },
  { from: "gate-fix", to: "saved", label: "borne atteinte" },
  { from: "verify", to: "saved", label: "défaut persistant" },
  { from: "review", to: "saved", label: "borne atteinte" },
] as const satisfies readonly { readonly from: string; readonly to: string; readonly label: string }[];

export const TICKET_LOOP_STEPS = [
  {
    id: "ticket",
    title: "Ticket prêt : implement + gate",
    summary: "Le dispatch prend un ticket prêt ; l'agent code en TDD sur une copie isolée, puis passe le gate.",
    states: ["ticket", "implement", "gate"],
    bound: null,
  },
  {
    id: "gate",
    title: "La boucle du gate",
    summary: "Si le gate rougit, l'agent corrige et le gate rejoue entièrement jusqu'à ce qu'il passe.",
    states: ["gate", "gate-fix"],
    bound: { constant: "MAX_GATE_FIXES", max: 3, unit: "corrections du gate" },
  },
  {
    id: "verify",
    title: "Verify",
    summary: "La machine lance la preuve sur le commit exact ; un agent frais lit le journal et rend un verdict.",
    states: ["verify"],
    bound: { constant: "MAX_VERIFY_SENDS", max: 2, unit: "envois de verify" },
  },
  {
    id: "review",
    title: "Review",
    summary: "Un autre agent frais relit le diff et ne bloque que sur un problème prouvé.",
    states: ["review"],
    bound: { constant: "MAX_REVIEW_ROUNDS", max: 3, unit: "tours de review" },
  },
  {
    id: "pr",
    title: "PR prête ou brouillon",
    summary: "Quand la preuve est acceptée et qu'aucun blocker ne reste, le run ouvre la PR, prête ou brouillon.",
    states: ["pr"],
    bound: null,
  },
  {
    id: "saved",
    title: "Borne atteinte : branche sauvée",
    summary: "Quand une borne est atteinte, la branche est sauvée et le ticket attend une reprise humaine.",
    states: ["saved"],
    bound: null,
  },
] as const satisfies readonly TicketLoopStep[];

/** Libellé de borne généré depuis la table : jamais écrit à la main dans le JSON archify. */
export const boundLabel = (bound: LoopBound): string => `max ${bound.max} ${bound.unit}`;

export const stepBoundLabel = (step: TicketLoopStep): string | null =>
  step.bound === null ? null : boundLabel(step.bound);
