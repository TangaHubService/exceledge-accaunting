import { vi } from "vitest";

/** Fixes today's date for a suite whose due dates and "last 30 days" figures only hold in late 2026. */
export function pinToday(day: string) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${day}T09:00:00Z`) });
}
