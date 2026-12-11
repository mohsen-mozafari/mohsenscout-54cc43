/**
 * Tri-state YouTube WebView authentication probe & strict message validation.
 *
 * Never treats an uninitialized or missing `window.ytcfg` object as logged-out,
 * and never accepts URL substring heuristics such as `loggedout` without verified
 * YouTube hostname, origin, and schema validation.
 */

export type AuthProbeState = 'logged_in' | 'logged_out' | 'unknown';

export type YouTubeAuthMode = 'signin' | 'signout';

export type AuthMessageResult = {
  valid: boolean;
  state: AuthProbeState;
  complete: boolean;
};

const ALLOWED_YOUTUBE_HOSTS = new Set(['m.youtube.com', 'www.youtube.com']);
const ALLOWED_EMBED_HOSTS = new Set(['m.youtube.com', 'www.youtube.com', 'youtube.com']);
const ALLOWED_AUTH_NAVIGATION_HOSTS = new Set([
  'accounts.google.com',
  'accounts.youtube.com',
  'm.youtube.com',
  'www.youtube.com',
  'youtube.com',
  'consent.youtube.com',
  'consent.google.com',
  'myaccount.google.com',
  'gds.google.com',
]);

export function isAllowedYouTubeAuthNavigationUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (rawUrl === 'about:blank') return true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return false;
    return ALLOWED_AUTH_NAVIGATION_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isAllowedYouTubeEmbedMessageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return false;
    return ALLOWED_EMBED_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isAllowedYouTubeAuthUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return false;
    return ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isAllowedYouTubeAuthOrigin(rawOrigin: string): boolean {
  if (!rawOrigin || typeof rawOrigin !== 'string') return false;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return false;
    if (!ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    return parsed.origin === rawOrigin;
  } catch {
    return false;
  }
}

export function parseYouTubeAuthMessage(
  rawData: string,
  expectedMode: YouTubeAuthMode,
  eventUrl?: string,
): AuthMessageResult {
  const invalid: AuthMessageResult = { valid: false, state: 'unknown', complete: false };
  if (typeof rawData !== 'string' || !rawData.trim()) return invalid;

  // If the WebView event carries a source URL, require it to be on an allowed YouTube HTTPS host.
  if (eventUrl !== undefined && !isAllowedYouTubeAuthUrl(eventUrl)) {
    return invalid;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return invalid;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalid;
  const record = Object.fromEntries(Object.entries(parsed));
  if (record.type !== 'yt_auth_state') return invalid;

  const state = record.state;
  if (state !== 'logged_in' && state !== 'logged_out' && state !== 'unknown') {
    return invalid;
  }

  const initialized = record.initialized;
  if (typeof initialized !== 'boolean') return invalid;

  const href = record.href;
  const origin = record.origin;
  if (typeof href !== 'string' || typeof origin !== 'string') return invalid;
  if (!isAllowedYouTubeAuthUrl(href) || !isAllowedYouTubeAuthOrigin(origin)) {
    return invalid;
  }

  try {
    const hrefUrl = new URL(href);
    if (hrefUrl.origin !== origin) return invalid;
  } catch {
    return invalid;
  }

  // Never trust a logged_in / logged_out claim when ytcfg was not initialized.
  if (!initialized || state === 'unknown') {
    return { valid: true, state: 'unknown', complete: false };
  }

  const complete =
    (expectedMode === 'signin' && state === 'logged_in') ||
    (expectedMode === 'signout' && state === 'logged_out');

  return { valid: true, state, complete };
}

export const AUTH_STATE_PROBE_JS = `
(function() {
  try {
    var loc = window.location;
    if (!loc || loc.protocol !== 'https:') return;
    var host = (loc.hostname || '').toLowerCase();
    if (host !== 'm.youtube.com' && host !== 'www.youtube.com') return;
    var state = 'unknown';
    var initialized = false;
    var val = undefined;
    if (window.ytcfg && typeof window.ytcfg.get === 'function') {
      val = window.ytcfg.get('LOGGED_IN');
    }
    if (typeof val !== 'boolean' && window.ytcfg && window.ytcfg.data_) {
      val = window.ytcfg.data_.LOGGED_IN;
    }
    if (typeof val === 'boolean') {
      initialized = true;
      state = val ? 'logged_in' : 'logged_out';
    }
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
      JSON.stringify({
        type: 'yt_auth_state',
        state: state,
        initialized: initialized,
        href: loc.href,
        origin: loc.origin
      })
    );
  } catch (e) {}
})();
true;
`;
