import { sanitizeEvent, type TelemetryEvent } from "./events.ts";
import { isSampled } from "./sampling.ts";

/** Le port de télémétrie : appelé par la racine, sans effet tant qu'aucun endpoint n'est configuré. */
export type Reporter = (event: TelemetryEvent) => void;

export type ReporterDeps = {
  readonly beacon?: (url: string, body: Blob) => boolean;
  readonly fetchFn?: (url: string, init: RequestInit) => Promise<unknown>;
};

/** En-tête W3C `traceparent` d'un événement : le trace-id y est celui de l'événement (AC-5). */
export const traceparentFor = (traceId: string): string => `00-${traceId}-${traceId.slice(0, 16)}-01`;

const defaultBeacon = (url: string, body: Blob): boolean => navigator.sendBeacon(url, body);

const defaultFetch = (url: string, init: RequestInit): Promise<unknown> => fetch(url, init);

/**
 * Crée le port `report(event)`. Sans endpoint : no-op strict (aucune exception, aucun appel
 * réseau). Sinon : événement masqué et échantillonné par session, envoyé par `sendBeacon` quand
 * disponible, sinon `fetch` keepalive portant le `traceparent` de l'événement ; tout échec
 * d'envoi est silencieux — l'observabilité ne casse jamais le produit.
 */
export const createReporter = (
  options: { readonly endpoint?: string | undefined; readonly sampleRate: number },
  deps: ReporterDeps = {},
): Reporter => {
  const endpoint = options.endpoint;
  if (endpoint === undefined || endpoint === "") {
    return () => undefined;
  }
  const beacon = deps.beacon ?? defaultBeacon;
  const fetchFn = deps.fetchFn ?? defaultFetch;
  return (event) => {
    if (!isSampled(event.sessionId, options.sampleRate)) {
      return;
    }
    const payload = JSON.stringify(sanitizeEvent(event));
    let sent = false;
    try {
      sent = beacon(endpoint, new Blob([payload], { type: "application/json" }));
    } catch {
      sent = false;
    }
    if (sent) {
      return;
    }
    try {
      const result = fetchFn(endpoint, {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          traceparent: traceparentFor(event.traceId),
        },
        body: payload,
      });
      void Promise.resolve(result).catch(() => undefined);
    } catch {
      return;
    }
  };
};
