/**
 * Places du pool `ticket-to-pr`, communes à tous les projets : une seule source de vérité, lue par
 * le workflow (option `concurrency`) et par le dispatch (budget global avant `start`). T3 compte
 * dans ce plafond les runs qui attendent un humain (gate) ; le dispatch, lui, libère la place d'un
 * run au gate dans le WIP par projet. Le repli à 2 est un changement de cette seule constante,
 * couvert par le test de `planDispatch`.
 */
export const POOL_CONCURRENCY = 3;
