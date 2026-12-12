import { redact } from "./redact.ts";

type TelemetryEventName = "error" | "vital" | "navigation";

type TelemetryAttrs = Readonly<Record<string, string | number | boolean>>;

/** Événement structuré envoyé au collecteur : jamais d'URL complète, jamais de secret (AC-2). */
export type TelemetryEvent = {
  readonly name: TelemetryEventName;
  readonly level: "error" | "info";
  readonly occurredAt: string;
  readonly sessionId: string;
  readonly pageLoadId: string;
  readonly release: string;
  readonly route: string;
  readonly traceId: string;
  readonly attrs: TelemetryAttrs;
};

/** Contexte d'une visite, fourni par la racine : horloge et identifiants injectables (tests déterministes). */
export type TelemetryContext = {
  readonly sessionId: string;
  readonly pageLoadId: string;
  readonly release: string;
  readonly route: () => string;
  readonly now: () => string;
  readonly newTraceId: () => string;
};

/** Mesure `web-vitals` réduite au nécessaire : nom, valeur, note et delta (AC-3). */
export type VitalMetric = {
  readonly name: string;
  readonly value: number;
  readonly rating: string;
  readonly delta: number;
  readonly id: string;
};

const MAX_TEXT: Readonly<Record<string, number>> = {
  message: 512,
  errorName: 128,
  stack: 2048,
  vital: 16,
  rating: 32,
};

const ALLOWED_ATTRS: Readonly<Record<TelemetryEventName, readonly string[]>> = {
  error: ["message", "errorName", "stack"],
  vital: ["vital", "value", "rating", "delta"],
  navigation: [],
};

const cleanText = (value: string, key: string): string => redact(value).slice(0, MAX_TEXT[key] ?? 256);

/** Retire requête et fragment d'une route, puis la masque comme toute valeur envoyée. */
const cleanRoute = (route: string): string => cleanText(route.split(/[?#]/)[0] ?? "", "route");

/**
 * Applique l'allowlist des `attrs` de l'événement et masque chaque valeur texte (AC-4) ;
 * une clé inconnue est supprimée, pas devinée, un nombre non fini est retiré.
 */
export const sanitizeEvent = (event: TelemetryEvent): TelemetryEvent => {
  const attrs: Record<string, string | number | boolean> = {};
  for (const key of ALLOWED_ATTRS[event.name]) {
    const value = event.attrs[key];
    if (typeof value === "string") {
      attrs[key] = cleanText(value, key);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      attrs[key] = value;
    } else if (typeof value === "boolean") {
      attrs[key] = value;
    }
  }
  return {
    ...event,
    release: cleanText(event.release, "release"),
    route: cleanRoute(event.route),
    attrs,
  };
};

const baseEvent = (
  ctx: TelemetryContext,
  name: TelemetryEventName,
  level: TelemetryEvent["level"],
  attrs: TelemetryAttrs,
): TelemetryEvent => ({
  name,
  level,
  occurredAt: ctx.now(),
  sessionId: ctx.sessionId,
  pageLoadId: ctx.pageLoadId,
  release: ctx.release,
  route: ctx.route(),
  traceId: ctx.newTraceId(),
  attrs,
});

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const stringProp = (value: Record<string, unknown>, key: string): string | undefined => {
  const prop = value[key];
  return typeof prop === "string" ? prop : undefined;
};

type CauseDescription = {
  readonly message: string;
  readonly errorName: string;
  readonly stack?: string;
};

/** Décrit n'importe quelle cause (Error, rejet, valeur quelconque) sans jamais lever. */
const describeCause = (cause: unknown): CauseDescription => {
  if (cause instanceof Error) {
    return {
      message: cause.message,
      errorName: cause.name,
      ...(cause.stack === undefined ? {} : { stack: cause.stack }),
    };
  }
  if (typeof cause === "string") {
    return { message: cause, errorName: "NonError" };
  }
  if (isRecord(cause)) {
    const message = stringProp(cause, "message");
    const stack = stringProp(cause, "stack");
    return {
      message: message ?? JSON.stringify(cause),
      errorName: stringProp(cause, "name") ?? "NonError",
      ...(stack === undefined ? {} : { stack }),
    };
  }
  return { message: String(cause), errorName: "NonError" };
};

/** Événement `error` d'une cause quelconque : message, nom, pile tronquée (AC-2). */
export const errorEvent = (ctx: TelemetryContext, cause: unknown): TelemetryEvent => {
  const described = describeCause(cause);
  return sanitizeEvent(
    baseEvent(ctx, "error", "error", {
      message: described.message,
      errorName: described.errorName,
      ...(described.stack === undefined ? {} : { stack: described.stack }),
    }),
  );
};

/** Événement `vital` d'une mesure `web-vitals` (AC-3). */
export const vitalEvent = (ctx: TelemetryContext, metric: VitalMetric): TelemetryEvent =>
  sanitizeEvent(
    baseEvent(ctx, "vital", "info", {
      vital: metric.name,
      value: metric.value,
      rating: metric.rating,
      delta: metric.delta,
    }),
  );

/** Événement `navigation` d'un changement de route, sans URL complète. */
export const navigationEvent = (ctx: TelemetryContext): TelemetryEvent =>
  sanitizeEvent(baseEvent(ctx, "navigation", "info", {}));
