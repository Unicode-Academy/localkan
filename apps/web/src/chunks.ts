/**
 * A deploy replaces the built files: a tab opened before it still points at the old ones,
 * and loading a part of the app on demand (the Markdown renderer…) then fails. Reload once to
 * get the new version.
 */
const KEY = 'localkan.chunkReloadAt';
/** Do not reload again this soon (the new version may be broken too: no reload loop). */
const AGAIN_MS = 30_000;

let reloading = false;

/** Reload for the new version; false when that was just tried (and did not help). */
export function reloadForNewVersion(): boolean {
  if (reloading) return true;
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(KEY) ?? 0);
  } catch {
    /* storage blocked: still reload once per page */
  }
  if (Date.now() - last < AGAIN_MS) return false;
  try {
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
  reloading = true;
  location.reload();
  return true;
}

/** Vite reports any part of the app that failed to load. */
export function reloadOnStaleChunks() {
  window.addEventListener('vite:preloadError', () => {
    reloadForNewVersion();
  });
}
