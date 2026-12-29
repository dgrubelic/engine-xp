/**
 * macOS notifications (#31), through Tauri's notification plugin only. Used by Clippy when the
 * app is not in front. Untested on a Mac by the agents (no Mac); in the browser and in tests
 * nothing is sent.
 */
import { isTauri } from '@tauri-apps/api/core';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';

let allowed: Promise<boolean> | null = null;

/** Ask macOS once per app run (its permission prompt shows the first time only). */
export function askNotifyPermission(): Promise<boolean> {
  if (!isTauri()) return Promise.resolve(false);
  allowed ??= (async () => {
    try {
      if (await isPermissionGranted()) return true;
      return (await requestPermission()) === 'granted';
    } catch {
      // No notifications then; Clippy's balloon and log still show everything.
      return false;
    }
  })();
  return allowed;
}

/** The app window is not the one in front (another app is, or it is hidden). */
export function appInBackground(): boolean {
  return document.visibilityState === 'hidden' || !document.hasFocus();
}

/** One notification, if macOS allows it. */
export async function notify(title: string, body: string): Promise<void> {
  if (!(await askNotifyPermission())) return;
  try {
    sendNotification({ title, body });
  } catch {
    // Same as above: the balloon and the log carry it.
  }
}

/** Tests: forget the answer. */
export function resetNotifyForTests(): void {
  allowed = null;
}
