# Lint opt-outs

Chaque changement de configuration lint, format ou types (règle coupée, assouplie, ajoutée) a sa
ligne ici, dans le même commit : `just guard` refuse sinon, même avec la levée humaine. Une règle
n'est coupée que si elle en contredit une autre ou bloque un cas légitime nommé.

| Date | Outil | Règle | Changement | Portée | Pourquoi | ADR |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
