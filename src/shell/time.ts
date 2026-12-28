/** Milliseconds until the next full minute (the taskbar clock ticks on the minute). */
export function msToNextMinute(now: Date): number {
  return 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds());
}
