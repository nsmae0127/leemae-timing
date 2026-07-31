import { Analytics } from "@apps-in-toss/web-framework";

export type ClientTelemetryEvent =
  | "connection_open"
  | "connection_ready"
  | "connection_reconnecting"
  | "connection_closed"
  | "clock_sync"
  | "round_start_requested"
  | "round_started"
  | "round_stop_requested"
  | "round_result"
  | "rewarded_ad_funnel"
  | "interstitial_ad_funnel"
  | "promotion_reward_result"
  | "client_error";

type TelemetryPrimitive = string | number | boolean;
export type ClientTelemetryFields = Record<string, TelemetryPrimitive | null | undefined>;

export function recordClientTelemetry(
  event: ClientTelemetryEvent,
  fields: ClientTelemetryFields = {},
): void {
  const sanitized = sanitizeFields(fields);

  if (import.meta.env.DEV) {
    console.info("[timing]", event, sanitized);
  }

  try {
    const pending = Analytics.impression({
      log_name: `timing_client_${event}`,
      ...sanitized,
    });
    void pending?.catch(() => undefined);
  } catch {
    // Telemetry must never affect gameplay or authentication.
  }
}

function sanitizeFields(fields: ClientTelemetryFields): Record<string, TelemetryPrimitive> {
  const sanitized: Record<string, TelemetryPrimitive> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "string") {
      sanitized[key] = value.slice(0, 96);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      sanitized[key] = value;
    } else if (typeof value === "boolean") {
      sanitized[key] = value;
    }
  }
  return sanitized;
}
