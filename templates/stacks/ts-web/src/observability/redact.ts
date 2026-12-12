const REDACTED = "[REDACTED]";

/**
 * Masque les secrets évidents d'une valeur texte avant tout envoi (fonction pure, sans I/O) :
 * emails, jetons `gh*`/`sk-`/`Bearer`, JWT, IBAN, cookies, `X-Api-Key`, `user:token@` d'URL et
 * paramètres de requête sensibles. Le masquage est prouvé par `tests/redact.property.test.ts`.
 */
export const redact = (value: string): string =>
  value
    // user:token@ dans une URL (avec ou sans schéma)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+(?::[^/\s@]*)?@/gi, `$1${REDACTED}@`)
    .replace(/\b[^\s/:@]+:[^\s/@]+@/g, `${REDACTED}@`)
    // Aucune URL complète ne part (AC-2) : une URL absolue ne garde que son chemin
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, (url) => {
      try {
        return new URL(url).pathname;
      } catch {
        return REDACTED;
      }
    })
    // JWT
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, REDACTED)
    // Cookie : la valeur entière, jusqu'à la fin de la chaîne ou de la ligne
    .replace(/\bcookie\s*[:=]\s*[^\n"']*/gi, `Cookie: ${REDACTED}`)
    // Authorization (schéma + jeton), puis Bearer/Basic seuls
    .replace(/\b(authorization|proxy-authorization)(\s*[:=]\s*)(?:\S+\s+)?\S+/gi, `$1$2${REDACTED}`)
    .replace(/\b(Bearer|Basic)\s+\S+/gi, `$1 ${REDACTED}`)
    // Paramètres de requête sensibles, avant les affectations génériques (\S+ y mangerait la suite)
    .replace(
      /([?&](?:token|access[_-]?token|refresh[_-]?token|password|passwd|secret|api[_-]?key|apikey|auth|session|cookie)=)[^&\s"']+/gi,
      `$1${REDACTED}`,
    )
    // Affectations de secrets (mot de passe, clé d'API, jeton…)
    .replace(
      /\b(x-api-key|password|passwd|secret|access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|token)(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s&,;"']+)/gi,
      `$1$2${REDACTED}`,
    )
    // Jetons de fournisseurs
    .replace(/\bgithub_pat_[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\bgh[pousr]_[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]+/g, REDACTED)
    // Emails
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, REDACTED)
    // IBAN espacé (groupes de quatre, le dernier peut être court) puis compact
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){4,6}(?: ?[A-Z0-9]{1,3})?\b/g, REDACTED)
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, REDACTED);
