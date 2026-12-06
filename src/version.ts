export const VERSION = "0.1.0";

/** Cursor's GitHub mention changes from @cursor to @build on this date. */
export const CURSOR_MENTION_CUTOVER = "2026-12-07T00:00:00Z";

export function cursorMention(now: Date = new Date()): "@cursor" | "@build" {
  return now.getTime() >= Date.parse(CURSOR_MENTION_CUTOVER) ? "@build" : "@cursor";
}
