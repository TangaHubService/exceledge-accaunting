/** Rwanda is two hours ahead of UTC all year. */
const AHEAD_MS = 2 * 3_600_000;

/**
 * The time now, moved so that its UTC day is today's date in Rwanda. Dates on documents are plain days kept at
 * midnight UTC, so "has this day started?" must be asked with this; between midnight and 2 am the UTC day is still yesterday.
 */
export const businessNow = (at = new Date()) => new Date(at.getTime() + AHEAD_MS);
