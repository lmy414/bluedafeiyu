const DEFAULT_API_TIMEOUT_MS = 10_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

export const ACTIVE_EVENT_TIMEOUT_MS = 250;
export const EVENT_PREVIEW_TIMEOUT_MS = 900;

export function apiTimeoutSignal(): AbortSignal {
  const value = process.env.API_TIMEOUT_MS?.trim() ?? '';
  const timeout = Number(value);
  const valid = /^\d+$/.test(value) && timeout > 0 && timeout <= MAX_TIMER_DELAY_MS;
  return AbortSignal.timeout(valid ? timeout : DEFAULT_API_TIMEOUT_MS);
}
