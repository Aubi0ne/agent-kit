/** SHA de 40 hexadécimaux : la seule forme acceptée comme base figée. */
export const PINNED_SHA = "0123456789abcdef0123456789abcdef01234567";
export const PINNED_SHA_256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

/** Réponse d'un faux agent : la balise est précédée des bannières de Sandcastle. */
export const banner = (summary) =>
  [
    "[Agent] Started",
    `[Agent] Working on ${summary}`,
    `some raw output\n<result>${JSON.stringify({ summary })}</result>`,
  ].join("\n");
