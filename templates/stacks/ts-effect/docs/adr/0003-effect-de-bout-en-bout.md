# Effect de bout en bout : un contrat, un serveur, une page

Chaque module expose son contrat HTTP (`api.ts` : Schemas, endpoints, erreurs typées avec leur
statut), que le serveur implémente (`server.ts`, Effect HttpApi sur Node) et dont le navigateur
dérive un client typé (`client.ts`) ; la page est en Effect UI (architecture Elm : Model, messages,
`update` pur, `view` ; I/O dans des Query et Commands, dépendances par Layer). Tests : handlers par
`HttpApiTest` (sans réseau), composants en Story (logique) et Scene (vue). Avant d'écrire du code Effect,
lire `node_modules/@effect/ui/AGENTS.md` et `node_modules/effect/ai-docs/`, écrits pour les agents et
alignés sur les versions installées. Pourquoi : une erreur ou un champ change en un seul endroit et le
compilateur signale chaque côté à adapter. Effect UI est en preview (installé depuis pkg.pr.new) :
profil expérimental, à revoir à sa sortie sur npm.
