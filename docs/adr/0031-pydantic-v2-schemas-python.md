# pydantic v2 pour le profil `python`

**Date :** 2026-12-11

La review de la PR #340 (zod 4 pour `ts`/`ts-web`, ADR 0030) demandait l'équivalent Python.
Le profil `python` montrait, dans `src/app/directory/_http.py`, une validation manuelle de la
réponse HTTP (`isinstance`, `cast` sur le corps JSON) avec un commentaire invoquant STD-011 sans
schéma, déclarait `dependencies = []`, et lisait l'environnement brut (`os.environ.get` dans le
test live) sans module propriétaire unique (STD-025). C'est le modèle que les agents recopient.
STD-011 exige pourtant une entrée externe validée « par un schéma » au point d'entrée.

Décision humaine du 2026-12-11 (verdict radar « Essayer » sur la question SOTA) : le profil
`python` dépend de **pydantic 2.14.4**, épinglé dans son `pyproject.toml` en dépendance runtime.
Sources vérifiées le 2026-12-11 : la documentation officielle (v2.14.4) se présente comme
« the most widely used data validation library for Python », « downloaded over 550M times/month »,
cœur écrit en Rust, JSON Schema natif, modes strict/lax, écosystème d'environ 8 000 paquets
PyPI (dont FastAPI) ; licence MIT (page du projet). La dépendance est justifiée au sens de
STD-043 par ce besoin (parser chaque entrée externe une fois, avec le type du modèle, les
erreurs structurées et le JSON Schema gratuit), cette adoption et cette maintenance, et la licence.

Forme imposée aux exemples du profil :

- la réponse HTTP de l'annuaire est lue par un modèle Pydantic (`model_validate`) dans `_http.py` ;
  le type manipulé est celui du modèle, jamais recopié à la main ; sémantique `ConfigDict` :
  `strict=True`, `frozen=True`, `extra="ignore"` explicite (parité du strip des champs inconnus
  côté zod) ; une réponse malformée (y compris un corps non-JSON) lève l'erreur nommée existante
  `DirectoryError`, avec le détail des champs fautifs ;
- un `UserId` marqué (`NewType`, qui seul crée un type distinct pour pyright — `Annotated` seul
  n'y suffit pas) n'est produit que par `parse_user_id` (`TypeAdapter` sur
  `Annotated[StrictStr, Field(min_length=1)]`) ; le port public `Directory.display_name` garde
  `user_id: str` (parité avec `port.ts` de l'ADR 0030), le parse se fait dans l'adaptateur, avant
  la requête ; la preuve que le marqueur tient est une canary dédiée (`user-id-brand`) : si le
  `NewType` disparaît, pyright cesse de refuser la `str` brute et la canary ne mord plus ;
- le domaine `config` est le propriétaire unique de l'environnement (STD-025) : `parse_env`
  valide un `Mapping` injecté par le point d'entrée (`os.environ` dans `__main__`, un dict dans
  les tests) et lève `InvalidEnvError` nommant les variables fautives ; mode lax, les variables
  d'environnement étant toujours des chaînes.

Vérification empirique (AC-6 du ticket #346) : sur l'exemple `python` composé, `just lint`
(ruff) et `just typecheck` (pyright strict) restent verts sans dette ajoutée ; le temps médian
de `just typecheck` passe de 3,0 s à 3,9 s (2026-12-11, machine du run). Le risque consigné est
le poids runtime d'une dépendance Rust supplémentaire dans un profil jusque-là sans dépendance ;
la preuve locale fait foi tant que la suite du profil reste verte.

Conséquences : un projet frais `python` reçoit pydantic et ces exemples ; en retrofit, le code
d'exemple n'est pas posé (`src/`, `tests/`, canaries et ADR 0002 dans `.example-files`) et la
dépendance runtime n'est pas exigée du legacy. Les projets existants ajoutent la dépendance avec
la spécialisation de leur module `config` propriétaire.

Status: accepted

Considered Options:
- **`pydantic-settings` (`BaseSettings`) par défaut** : écarté pour le template. C'est le SOTA
  écosystème des réglages (sources `.env`, secrets, CLI), mais STD-021 veut l'env injecté et
  testable sans lecture globale cachée, et STD-043 refuse une 2ᵉ dépendance pour des sources
  que l'exemple n'utilise pas. Le module `config` est le seam : un projet qui a besoin de ces
  sources branche `pydantic-settings` derrière `parse_env`, sans toucher aux appelants.
- **`msgspec`** : non lu dans cette session et écarté faute de besoin de performance de
  sérialisation prouvé dans le kit (STD-043) ; il reste le candidat si un profil a un chemin
  chaud de décodage mesuré.
- **Garde manuel / `dataclasses` + `isinstance`** : écarté. C'est le modèle recopié par les
  agents, il recopie les types à la main et il invoquait STD-011 sans schéma.
- **Porter `UserId` dans le port `Directory`** : écarté. Le port `ts` de l'ADR 0030 garde
  `string` et parse dans l'adaptateur ; garder la même API publique entre stacks maintient les
  suites de contrat en miroir. Un `UserId` de domaine transversal serait un changement des trois
  stacks à la fois, hors de ce ticket.
- **Mode lax par défaut (défaut Pydantic)** : écarté pour les réponses JSON. Les coercitions
  silencieuses (`"42"` → `42`) contredisent la parité zod et masquent les dérives de contrat ;
  le lax reste pour l'env, où la source est par construction textuelle.
