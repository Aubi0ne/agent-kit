/**
 * Échantillonnage déterministe par `sessionId` : la décision ne dépend que de la session et du
 * taux, jamais d'un tirage au fil de l'eau — une visite n'est donc jamais échantillonnée au
 * milieu (AC-6). À graine fixe (un `sessionId` de test), la décision se rejoue à l'identique.
 * Un taux hors bornes est ramené à [0, 1] ; `NaN` retient rien.
 */
export const isSampled = (sessionId: string, rate: number): boolean => {
  if (Number.isNaN(rate) || rate <= 0) {
    return false;
  }
  if (rate >= 1) {
    return true;
  }
  // FNV-1a sur les unités de code : stable entre environnements, sans dépendance.
  let hash = 0x811c9dc5;
  for (let index = 0; index < sessionId.length; index += 1) {
    hash ^= sessionId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash / 0x1_0000_0000 < rate;
};
