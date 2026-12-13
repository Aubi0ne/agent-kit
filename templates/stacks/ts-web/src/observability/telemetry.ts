import { onCLS, onINP, onLCP, onTTFB } from "web-vitals";
import { errorEvent, navigationEvent, vitalEvent, type TelemetryContext, type VitalMetric } from "./events.ts";
import { createReporter, type Reporter, type ReporterDeps } from "./reporter.ts";

export type VitalRegistrar = {
  readonly onLCP: (callback: (metric: VitalMetric) => void) => void;
  readonly onCLS: (callback: (metric: VitalMetric) => void) => void;
  readonly onINP: (callback: (metric: VitalMetric) => void) => void;
  readonly onTTFB: (callback: (metric: VitalMetric) => void) => void;
};

const defaultRegistrar: VitalRegistrar = { onLCP, onCLS, onINP, onTTFB };

const defaultId = (): string => {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
};

const defaultTraceId = (): string => defaultId().replace(/-/g, "").slice(0, 32);

type ContextDeps = {
  readonly now?: (() => string) | undefined;
  readonly newId?: (() => string) | undefined;
  readonly newTraceId?: (() => string) | undefined;
};

/** Contexte d'une visite : session et chargement distincts, route lue à l'événement. */
export const createTelemetryContext = (release: string, deps: ContextDeps = {}): TelemetryContext => {
  const newId = deps.newId ?? defaultId;
  return {
    sessionId: newId(),
    pageLoadId: newId(),
    release,
    route: () => globalThis.location.pathname,
    now: deps.now ?? (() => new Date().toISOString()),
    newTraceId: deps.newTraceId ?? defaultTraceId,
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const readProp = (value: Event, key: string): unknown => {
  const record: unknown = value;
  return isRecord(record) ? record[key] : undefined;
};

/** Branche `window.error`, `unhandledrejection` et `popstate` sur le port ; retourne le débranchement. */
export const installErrorHandlers = (
  report: Reporter,
  ctx: TelemetryContext,
  target: Window = window,
): (() => void) => {
  const onError = (event: Event): void => {
    try {
      const error = readProp(event, "error");
      const message = readProp(event, "message");
      report(errorEvent(ctx, error !== undefined ? error : typeof message === "string" ? message : "Unknown error"));
    } catch {
      return;
    }
  };
  const onRejection = (event: Event): void => {
    try {
      report(errorEvent(ctx, readProp(event, "reason")));
    } catch {
      return;
    }
  };
  const onPopstate = (): void => {
    try {
      report(navigationEvent(ctx));
    } catch {
      return;
    }
  };
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  target.addEventListener("popstate", onPopstate);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
    target.removeEventListener("popstate", onPopstate);
  };
};

/** Enregistre LCP, CLS, INP et TTFB (`web-vitals`) comme événements `vital` (AC-3). */
export const installVitals = (
  report: Reporter,
  ctx: TelemetryContext,
  registrar: VitalRegistrar = defaultRegistrar,
): void => {
  const onVital = (metric: VitalMetric): void => {
    report(vitalEvent(ctx, metric));
  };
  registrar.onLCP(onVital);
  registrar.onCLS(onVital);
  registrar.onINP(onVital);
  registrar.onTTFB(onVital);
};

type TelemetryOptions = {
  readonly endpoint?: string | undefined;
  readonly sampleRate: number;
  readonly release: string;
};

type TelemetryDeps = ReporterDeps &
  ContextDeps & {
    readonly registerVitals?: VitalRegistrar | undefined;
    readonly target?: Window | undefined;
    /**
     * Port fourni par l'appelant (adapter opt-in, ex. Sentry par la recette
     * `just observe-sentry`) : il remplace le reporter beacon de base, échantillonnage
     * inclus. Sans lui, le comportement de base est inchangé (endpoint ou no-op).
     */
    readonly reporter?: Reporter | undefined;
  };

/**
 * Branche le port à la racine de l'application : contexte de visite, gestionnaires d'erreurs et
 * vitals. Sans endpoint ni reporter fourni, `report()` ne fait rien (AC-1). Retourne le
 * débranchement des gestionnaires (les vitals, une fois enregistrés, ne se désenregistrent pas).
 */
export const installTelemetry = (options: TelemetryOptions, deps: TelemetryDeps = {}): (() => void) => {
  const ctx = createTelemetryContext(options.release, deps);
  const report = deps.reporter ?? createReporter({ endpoint: options.endpoint, sampleRate: options.sampleRate }, deps);
  const removeHandlers = installErrorHandlers(report, ctx, deps.target ?? window);
  installVitals(report, ctx, deps.registerVitals ?? defaultRegistrar);
  return removeHandlers;
};
