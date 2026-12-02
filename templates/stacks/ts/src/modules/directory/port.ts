/** Annuaire : nom affiché d'un utilisateur, `undefined` s'il est inconnu. */
export interface Directory {
  readonly displayName: (id: string) => Promise<string | undefined>;
}
