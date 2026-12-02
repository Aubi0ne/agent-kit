# Lint opt-outs

Chaque changement de configuration lint, format ou types (règle coupée, assouplie, ajoutée) a sa
ligne ici, dans le même commit : `just guard` refuse sinon, même avec la levée humaine. Une règle
n'est coupée que si elle en contredit une autre ou bloque un cas légitime nommé.

| Date | Outil | Règle | Changement | Portée | Pourquoi | ADR |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-11-26 | ruff | `D` (pydocstyle) | coupée | tout | Une docstring est un jugement (STD-004), pas une règle mécanique | — |
| 2026-11-26 | ruff | `CPY001` | coupée | tout | En-tête de copyright : politique propre à chaque organisation | — |
| 2026-11-26 | ruff | `COM812`, `ISC001` | coupées | tout | Conflit documenté avec `ruff format` | — |
| 2026-11-26 | ruff | `S101`, `PLR2004` | coupées | `tests/` | `assert` et valeurs attendues sont la forme même d'un test | — |
| 2026-12-02 | pytest | marqueur `live`, exclu de `unit` | ajout | `pytest.ini` | Contrats contre les vrais services (STD-037), choisis par le runner et lancés par `just integration-live` seulement : jamais de `skipif` | — |
