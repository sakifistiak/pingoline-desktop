// Asks pingoline.com whether a newer desktop build is out.
// The owner sets it in Admin → Settings → App releases.
export const APP_VERSION = __APP_VERSION__;
const ENDPOINT = 'https://pingoline.com/api/app/latest';
const SNOOZE_KEY = 'pingoline_update_snooze';
const SNOOZE_MS = 24 * 60 * 60 * 1000;

export function platform() {
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
  return 'linux';
}

export async function checkForUpdate() {
  const url = `${ENDPOINT}?app=desktop&platform=${platform()}&version=${encodeURIComponent(APP_VERSION)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const info = await res.json();
  if (!info.update_available) return null;
  if (!info.required && snoozed(info.latest_version)) return null;
  return info;
}

/** "Later": ask again for this version after a day. */
export function snooze(version) {
  localStorage.setItem(SNOOZE_KEY, JSON.stringify({ version, at: Date.now() }));
}

function snoozed(version) {
  try {
    const s = JSON.parse(localStorage.getItem(SNOOZE_KEY) || 'null');
    return s && s.version === version && Date.now() - s.at < SNOOZE_MS;
  } catch {
    return false;
  }
}

/**
 * Downloads and installs the update inside the app, then restarts it.
 * onProgress gets 0..1 (null while the size is unknown).
 * Returns false when this build can't update itself: offer the download instead.
 */
export async function installUpdate(onProgress) {
  if (window.__TAURI_INTERNALS__) {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) return false;
    let total = 0;
    let got = 0;
    await update.downloadAndInstall((e) => {
      if (e.event === 'Started') total = e.data.contentLength || 0;
      if (e.event === 'Progress') got += e.data.chunkLength;
      onProgress(e.event === 'Finished' ? 1 : total ? got / total : null);
    });
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
    return true;
  }
  if (window.pingolineUpdater) {
    window.pingolineUpdater.onProgress(onProgress);
    await window.pingolineUpdater.install();
    return true;
  }
  return false;
}

/** Opens the download in the user's browser (Tauri or Electron). */
export async function openDownload(url) {
  if (window.__TAURI_INTERNALS__) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}
