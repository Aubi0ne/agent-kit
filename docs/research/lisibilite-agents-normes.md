# Recherche — « norme ELI5 » et lisibilité des réponses d'agents (langage clair, FALC, BLUF)

**Statut :** synthèse parent (orchestrateur) de deux recherches mono-agent du 2026-12-13 :
Claude Opus 5.5 (`lisibilite-agents-eli5-opus.md`, 227 l.) et un second draft
(`lisibilite-agents-eli5-neon.md`, 198 l.) dont le fournisseur a rapporté l'exécution par
`gemini-flash-worker-agy` et non `gemini-pro-orchestrator-neon` demandé — traité ci-dessous comme
une seconde lecture, pas comme un verdict Neon vérifié. Les deux drafts sont supprimés après
synthèse ; ce fichier est la référence unique.
**Date :** 2026-12-13.
**Question (mot pour mot) :** « Et tout ce qui est norme eli5 ou les trucs du genre ça pourrait
être pertinent ? »
**Périmètre :** statut réel d'ELI5 et des normes adjacentes formalisées, sur sources primaires
seulement ; pertinence pour un lecteur expert qui survole des réponses d'agents sur T3 Code
mobile, preuves `fichier:ligne` requises ; règle proposée (non appliquée) pour étendre
`home-perso#20`. Le radar lisibilité (verdict `Essayer`, causes b contrat absent + c rendu T3,
a modèle non prouvé) est repris, pas refait.
**Interdits respectés :** aucun commit, push, PR, issue ni changement du Home. Tout contenu non
ouvert est marqué « non lu ».

**Recoupement local :** `grep -rniE "eli5|falc|plain language|langage clair|bluf|pyramid|flesch"`
sur le dépôt et le Home ne donne que deux occurrences sans rapport avec le chat
(`.agents/skills/writing-for-agents/SKILL.md:39`, divulgation progressive appliquée aux skills ;
`matrice-agentic-sota.md:18`, « Poteto Pyramid », sujet vérification). La capacité existe donc
déjà pour les skills, pas pour les réponses.

## 1. ELI5 au réel : pas une norme, un règlement de modération

- **Statut :** convention de communauté Reddit (`r/explainlikeimfive`), sans organisme
  normatif, sans version ni critère vérifiable autre que le jugement des modérateurs. Aucun
  organisme (ISO, W3C, administration) ne publie de « norme ELI5 ».
- **Texte lu :** Opus a lu la page `about/rules` via une copie Wayback du 2026-05-16
  (`web.archive.org/web/20260516215839/https://old.reddit.com/r/explainlikeimfive/about/rules`)
  ; l'accès direct Reddit répond 403 (constaté aussi par le second draft, qui marque donc les
  règles « non ouvertes directement »). Le wiki complet `/wiki/rules` est **non lu**.
- **Encart fondateur :** « LI5 means friendly, simplified and layperson-accessible explanations -
  not responses aimed at literal five-year-olds. »
- **Règle 4 « Explain for laypeople » :** « assume no knowledge beyond a typical secondary
  education program. Avoid unexplained technical terms. »
- **Règle 3 :** « Short/succinct answers are not explanations, even if factually correct. »
- **Règle 2 :** exclut les « Straightforward answers/facts » et « Whole topic overviews ».
- Le text ne prescrit **aucune analogie** ; « ELI5 = analogies » est un usage courant, pas une
  règle lue. Pour un LLM, l'étiquette induit néanmoins ce glissement (cf. §3).

## 2. Normes adjacentes formalisées (sources primaires lues)

### 2.1 Langage clair — la seule norme formelle est payante et non lue

- **ISO 24495-1:2023** (*Plain language — Part 1*) : seule norme formelle du lot.
  `iso.org/standard/78907.html` → 403, texte intégral payant : **non lu** (les deux drafts).
- **IPLF** (International Plain Language Federation, co-auteure de la définition de 2014 qui
  sert de socle à la norme ; lu par le second draft) :
  `iplfederation.org/about-plain-language`, `iplfederation.org/advancing-standards`.
  Définition : « wording, structure, and design are so clear that the intended readers can
  easily find what they need, understand what they find, and use that information. »
  Quatre principes : **relevant** (très peu de superflu), **findable**, **understandable**,
  **usable** — toujours relatifs aux *lecteurs visés*, jamais à une simplification uniforme.
- **États-Unis — loi et guidelines officielles :** *Plain Writing Act of 2010*
  (`govinfo.gov/content/pkg/PLAW-111publ274`) : écriture « appropriate to the subject or field
  and intended audience ». Guidelines GSA lues sur `digital.gov/guides/plain-language/…`
  (+ archive `github.com/GSA/plainlanguage.gov`) :
  - « write for your audience » ; refus explicite du nivellement par le bas : « Don't write for
    an 8th-grade class if your readers are PhD candidates » (`…/principles`).
  - « Express only one idea in each sentence » ; paragraphes ≤150 mots, 3-8 phrases,
    un sujet par paragraphe (`…/writing/clear-short`, archive `write-short-sentences.md`).
  - « Summarize lengthy documents up-front » ; « Use lists » ; idée principale avant exceptions
    et conditions ; tests auprès des lecteurs comme validation (`…/test`) — pas de formule.
  - Page digitale « avoid jargon » : lue par le second draft via l'archive GSA
    (termes techniques admis, jargon superflu banni), **non lue** sur digital.gov par Opus.
- **Royaume-Uni — GOV.UK (obligatoire sur son périmètre)**, pages lues des deux drafts :
  `guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/writing-guidelines/…`
  - `clear-language/` : « Plain English is mandatory for all of GOV.UK » ; couper les phrases
    >25 mots ; paragraphes ≤5 phrases ; voix active.
  - Section « Write clearly for specialists too » : « Where you need to use specialist terms,
    you can » — les expliquer à la première occurrence suffit. **C'est la phrase qui tranche
    notre cas : un lecteur expert ne doit pas être traité en profane.**
  - `clear-structure/` : « Put the most important information first » (pyramide inversée) ;
    les lecteurs survolent, titres frontloadés.
  - `summaries/` (lu par le second draft) : résumés ≤160 caractères, sans amorce redondante.
  - `formatting-content/text-formatting/tables/` (idem) : pas de tableau quand des listes
    suffisent ; limiter largeur/colonnes à l'écran du lecteur.

### 2.2 FALC / Easy-to-read — standard associatif, public différent

- **Propriétaire :** Inclusion Europe, *Information for all* (2010, cofinancé par la Commission
  européenne) — `inclusion-europe.eu/easy-to-read-standards-guidelines/`. Standard associatif
  européen, **pas** une norme ISO/CEN. Public : personnes avec déficience intellectuelle.
- **Lu par Opus :** PDF EN `EN_Information_for_all.pdf` (40 p.), règles numérotées :
  impliquer les personnes concernées (5) ; ne pas infantiliser les adultes (3) ; expliquer les
  mots difficiles, exemples (7-8) ; pas de métaphores (10) ; éviter pourcentages et grands
  nombres (13) ; une phrase par ligne (17) ; jamais couper un mot sur deux lignes (18) ;
  une idée par phrase (19) ; ne pas donner plus d'information que nécessaire (22) ;
  l'important au début ou en gras (23) ; peu de niveaux de listes, tableaux « very hard to
  understand », pas de colonnes (24-27).
- **Lu par le second draft :** checklist officielle 2020 et FAQ Inclusion Europe — mêmes
  contraintes en résumé (nouvelle phrase = nouvelle ligne, réexpliquer chaque mot difficile
  **à chaque occurrence**, relecture par le public cible). PDF FR/EN nets **non lus** par ce
  draft (extraction impossible), page Unapei FALC en 404.
- **Contrepoint W3C (lu par le second draft) :** WCAG 2.2 SC 3.1.5 *Reading Level* (AAA) —
  pour un contenu spécialisé au-delà du secondaire inférieur, le W3C préconise un **résumé
  complémentaire** plutôt que la réécriture simplifiée, et exclut noms propres et titres de
  l'évaluation (`w3.org/WAI/WCAG22/Understanding/reading-level.html`). C'est exactement notre
  régime : résumé d'abord, texte technique intact ensuite.

### 2.3 Réponse d'abord — BLUF, pyramide, pyramide inversée

- **BLUF (AR 25-50, U.S. Army, 2020) :** Opus a tenté un PDF en 404 (**non lu**). Le second
  draft a lu un autre PDF officiel (`armypubs.army.mil/…/ARN42124-AR_25-50-007-WEB-13.pdf`),
  §1-38/1-39 : point principal placé au début (« bottom line », fin de parenthèse tronquée à
  l'extraction, non reconstruite), voix active, ~15 mots/phrase, paragraphes ≤10 lignes,
  une page maxi + annexes. Aligné sur le *Plain Writing Act*.
- **Pyramid Principle (Minto) :** méthode commerciale propriétaire. Site de l'autrice lu
  (`barbaraminto.com/`, `/concept`) : idées « organized as a pyramid under a single point »,
  descendre du sommet vers les preuves (cadre SCQ). Livre 1996 payant : **non lu**.
- **Pyramide inversée (NN/g, Schade 2018, lu par Opus) :** information la plus importante
  d'abord ; le lecteur peut s'arrêter à tout moment avec l'essentiel ; vaut « on any screen
  size » (`nngroup.com/articles/inverted-pyramid/`). Même prescription chez GOV.UK (§2.1).

### 2.4 Divulgation progressive (NN/g, Nielsen 2006 — lu par les deux drafts)

- Source : `nngroup.com/articles/progressive-disclosure/`. Paternité du terme non établie
  dans la page (2 drafts d'accord).
- Mécanisme : montrer d'abord « only a few of the most important options », le reste « only
  if a user asks for them » ; « Deferring secondary material is also a key guideline for
  mobile design » ; gain aussi pour les experts (évite de balayer la longue liste secondaire).
- Limite : « designs that go beyond 2 disclosure levels typically have low usability » —
  **deux niveaux au plus**, avec un titre de pliage qui dit ce qui s'y trouve.
- Complété par le second draft : balayage en F sur mobile (`f-shaped-pattern…` : points clés
  dans les 2 premiers paragraphes, 2 premiers mots des titres porteurs de sens, mots-clés en
  gras, listes) et effet mobile mesuré (`mobile-content/`, n=276 : compréhension égale sur
  texte simple, **ralentissement** sur texte dense ; fenêtre étroite = mémoire de travail
  limitée). Le kit emploie déjà ce principe pour les skills.

### 2.5 Formules de lisibilité (Flesch-Kincaid) — non lues, rejetées comme gate

- Rapport primaire Kincaid et al. 1975 (Navy Report 8-75) : PDF DTIC/UCF en 403 dans les deux
  drafts ; seule la notice `stars.library.ucf.edu/istlibrary/56/` lue : formules recalculées
  pour la Navy sur 531 engagés et 18 extraits de manuels techniques. Formule et limites
  déclarées : **non lues**. Article Flesch 1948 : paywall, non lu.
- NN/g 2015 (lu par le second draft) : elles ne comptent que longueurs de mots/phrases —
  « only an approximation of what really matters » ; la terminologie exacte du métier
  **améliore** la compréhension technique tout en abaissant le score. Ni GOV.UK ni digital.gov
  n'exigent de score : validation par tests lecteurs. Signal bruité sur du français technique
  parsemé de `fichier:ligne` — **à ne pas ajouter à `just check`**.

## 3. Pertinence pour un lecteur expert sur mobile

Cible : la personne connaît le kit, survole sur téléphone, veut le verdict puis des preuves
`fichier:ligne` — et lit déjà 27 « et maintenant ? », 9 « on peut clôturer ? », 17 « pas
compris / réexplique » sur 50 conversations (`home-perso#20`, rétro du 2026-12-04).

**(i) ELI5 littéral : contre-productif.** Règle 4 suppose un lecteur sans connaissance au-delà
du secondaire ; règle 3 interdit les réponses courtes factuelles ; règle 2 exclut les réponses
factuelles directes. C'est l'inverse exact du besoin (verdict court d'abord, preuves exactes
ensuite). L'étiquette pousse en outre un LLM vers analogies et effacement des identifiants
techniques. **Ne pas nommer la règle « ELI5 ».**

**(ii) Noyau transposable, chaque élément rattaché à sa source :**
- *Réponse d'abord* — BLUF (§2.3), GOV.UK pyramide inversée, NN/g, Minto, FALC règle 23.
- *Une idée par phrase, phrases courtes* — digital.gov, FALC règle 19, GOV.UK (>25 mots).
- *Jargon gardé, défini à la première occurrence* — GOV.UK « specialists too », digital.gov,
  Plain Writing Act (« appropriate to the intended audience »), IPLF (*intended readers*).
- *Résumé puis détails pliés, ≤2 niveaux* — NN/g progressive disclosure, digital.gov
  (« summarize up-front »), AR 25-50 (1 page + annexes) ; le pliage de #347 en relève.
- *Listes courtes plutôt que tableaux larges/colonnes* — GOV.UK tables, FALC règles 25-27,
  digital.gov (« use lists »). Recoupe la cause (c) : un tableau large déborde sur T3 mobile.
- *Ne pas en dire plus que nécessaire* — IPLF principe *relevant*, FALC règle 22. Cible la
  narration répétée « N/5 rendus » qui coûte à chaque retour de délégué.

**(iii) À écarter ou surdimensionné :** FALC verbatim (relecture par des personnes en
situation de handicap intellectuel, réexpliquer chaque mot à chaque occurrence, une phrase par
ligne, interdiction des pourcentages règle 13 — alors qu'un expert veut « 3/5 » exact),
niveaux scolaires de lisibilité grand public, scores Flesch-Kincaid en gate mécanique.

## 4. Nommage et règle proposée pour `home-perso#20` (proposition, non appliquée)

**Nommage :** ni « ELI5 » (glissement analogique, règles inverses du besoin) ni « FALC »
(accessibilité handicap intellectuel). Titre recommandé dans `global/AGENTS.md` :
**« Écriture mobile — réponse d'abord, langage clair pour spécialistes, détails pliés »**.

**Texte proposé (5 lignes, étend l'AC-1 existant de `home-perso#20` sans rien perdre) :**
1. Réponse d'abord : verdict, état ou action en 1-2 phrases en tête, sans le répéter ;
   questions numérotées avec recommandation en premier ; réponse finale terminée par
   « État / Ta prochaine action / Clôturable ».
2. Langage clair pour expert : une idée par phrase (≤25 mots, voix active) ; garder termes
   exacts, chiffres exacts et preuves `fichier:ligne` ; expliquer tout identifiant interne
   (`STD-xxx`, `AC-n`, `#num`) à sa première mention ; ni analogie ni vulgarisation.
3. Détails pliés, deux niveaux au plus : en ouvert, seulement ce qui sert à décider ; le reste
   en `<details>` au titre explicite ou dans un fichier lié ; aucune narration d'attente
   répétée (« N/5 rendus »).
4. Format mobile : listes courtes plutôt que tableaux ; tableau seulement si ≤3 colonnes
   courtes ; schéma = visuel rendu (`html_render`/Artifact), jamais d'ASCII.
5. Liens cliquables Markdown au libellé descriptif court (jamais nu ni en code inline),
   compréhensibles même tronqués sur petit écran.

Traçabilité : L1 = AR 25-50 §1-38b, GOV.UK clear-structure, Minto ; L2 = GOV.UK
clear-language, digital.gov clear-short, IPLF ; L3 = NN/g progressive disclosure, FALC
règle 22, #347 ; L4 = GOV.UK tables, FALC règles 25-27, cause (c) T3 ; L5 = GSA
*write-effective-links*, `global/AGENTS.md:77` existant.

## 5. Angles morts, non-lus et limites

- **ISO 24495-1:2023 intégral : non lu** (403/payant) — seule norme formelle du lot ; seuls
  la définition et les 4 principes publiés par l'IPLF (co-auteure) ont été lus. La conformité
  des guidelines ci-dessus à la norme n'est pas vérifiée contre son texte.
- **ELI5 :** lu via Wayback (Opus), wiki complet non lu ; le second draft n'a rien ouvert
  (403 Reddit) — les citations verbatim du §1 reposent sur la seule lecture Opus.
- **BLUF :** divergence entre drafts — 404 pour Opus, PDF officiel différent lu par le second
  draft (§1-38b tronqué à l'extraction, non reconstruit). À retenir comme « lu partiellement ».
- **FALC :** brochure EN lue par Opus, checklist+FAQ par le second draft ; PDF FR et
  checklist 2020 FR **non lus**.
- **Non lus aussi :** livre de Minto (payant), rapport Kincaid 1975 et article Flesch 1948
  (403/paywall), page digital.gov « avoid jargon » (Opus), guide français DITP du langage
  clair (non ouvert).
- **Provenance du second draft :** le fournisseur a rapporté `gemini-flash-worker-agy`
  exécuté pour `gemini-pro-orchestrator-neon` demandé. Ses apports uniques (IPLF, archive
  GSA, AR 25-50, WCAG 3.1.5, données `home-perso#20`) sont cités avec leur source primaire
  ci-dessus, mais sans l'autorité d'une revue Neon confirmée.
- **Effet réel non mesuré :** aucune de ces normes ne prouve qu'un modèle (ember-1.1-free-max
  inclus) s'y conformera spontanément. La règle traite la cause (b) ; la cause (c) (rendu T3 :
  tableaux sans scrollbar, liens coupés, async jamais plié) reste hors d'une consigne
  d'écriture. Vérification attendue : rejouer le même fil avec et sans la règle et compter
  les lignes lues avant verdict (radar, `Essayer`).
