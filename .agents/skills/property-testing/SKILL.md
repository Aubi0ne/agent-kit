---
name: property-testing
description: Écrire des tests de propriété (fast-check en TypeScript, Hypothesis en Python) plutôt qu'une liste d'exemples, quand une logique pure porte un invariant. Utiliser pendant le TDD dès qu'une fonction a un aller-retour, une idempotence, une conservation, un ordre ou un oracle de référence (STD-039), ou quand des tests d'exemples semblent tautologiques.
---

# Tests de propriété

Un exemple prouve un cas ; une propriété prouve une loi sur des centaines d'entrées générées, puis
**réduit** (shrinking) un échec au plus petit contre-exemple. Elle est aussi plus dure à truquer : on
ne peut pas « faire passer » une loi en codant en dur la sortie attendue. Profils du kit : `fast-check`
(`ts`, `ts-web`, `ts-effect`), `hypothesis` (`python`) ; exemple dans `greet.property.test.ts` /
`tests/test_greeting_properties.py`.

## Quand
Une logique **pure** (STD-021) qui porte une de ces lois — sinon, des exemples suffisent :

| Loi | Forme | Exemple |
| :--- | :--- | :--- |
| Aller-retour | `decode(encode(x)) == x` | sérialisation, parse/format, chiffrement |
| Idempotence | `f(f(x)) == f(x)` | normalisation, dédoublonnage, tri |
| Invariance | `f(bruit(x)) == f(x)` | blancs, casse, ordre des clés |
| Conservation | une mesure ne change pas | total d'un panier réparti, nombre d'éléments |
| Ordre / bornes | la sortie respecte une relation | tri croissant, résultat dans `[min, max]` |
| Oracle | `f(x) == reference(x)` | nouvelle implémentation vs l'ancienne, ou vs une version naïve |
| Ne plante jamais | toute entrée valide donne un résultat ou une erreur typée | parseurs d'entrées externes |

## Comment
1. Écrire la loi en une phrase de domaine ; c'est le nom du test (STD-035).
2. Générer les entrées valides du domaine, pas « n'importe quelle chaîne » si le domaine l'interdit :
   composer les générateurs (`fc.record`, `fc.oneof`, `st.builds`) ; filtrer peu (`filter` jette des
   essais, préférer construire directement des valeurs valides).
3. Rendre l'échec reproductible (STD-032) : graine fixe (`fc.assert(…, { seed, numRuns })`) ou
   `@settings(derandomize=True, database=None)`. Quand un contre-exemple est trouvé, le garder aussi
   comme test d'exemple nommé (STD-033).
4. Garder 1 à 3 exemples nommés à côté : ils documentent les cas que le lecteur cherche.

## Anti-patterns
- **Propriété qui recalcule l'implémentation** (`expect(total(xs)).toBe(xs.reduce(...))`) : tautologique,
  elle valide le bug avec le code. L'oracle doit être indépendant (plus naïf, ou une loi).
- **Générateur trop étroit** (toujours des noms ASCII de 5 lettres) : la propriété ne teste rien de plus
  qu'un exemple.
- **Hasard non rejouable** : un échec qui ne se reproduit pas est un test instable.
- **Propriété sur du code impur** (horloge, réseau, base) : injecter d'abord (STD-021), ou tester un
  modèle à états avec `fc.commands` / `RuleBasedStateMachine` si c'est vraiment l'objet.
