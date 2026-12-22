import type { SourceState } from "../marketing/types";

export interface SourceQuality {
  configured: boolean | null;
  requestSucceeded: boolean | null;
  dataReceived: boolean | null;
  fresh: boolean | null;
  complete: boolean | null;
  status: string;
  details: string[];
}

/**
 * Convert a provider status into conservative quality signals.
 * "ok" means the request completed; it does not prove freshness or coverage.
 */
export function getSourceQuality(
  source: SourceState,
  dataReceived: boolean | null = null,
): SourceQuality {
  const configured = source.status === "not-configured" ? false : source.status === "error" ? null : true;
  const requestSucceeded = source.status === "ok" || source.status === "empty" || source.status === "partial";
  const complete = source.status === "partial" || source.status === "error" || source.status === "not-configured"
    ? false
    : null;

  return {
    configured,
    requestSucceeded,
    dataReceived,
    fresh: null,
    complete,
    status: source.status,
    details: source.message ? [source.message] : [],
  };
}
