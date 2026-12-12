/**
 * GHCR Manager Update Checker Service
 * Compares semantic versioning (SemVer) against GitHub Releases,
 * extracts formatted in-app release notes, and manages retries/cooldowns.
 */

export const GITHUB_RELEASES_OWNER = 'nitaidor';
export const GITHUB_RELEASES_REPO = 'GHCR-Manager';

export const AUTO_CHECK_SUCCESS_COOLDOWN_MS = 12 * 60 * 60 * 1000;
export const AUTO_CHECK_FAILURE_COOLDOWN_MS = 60 * 1000;
export const DEFAULT_AUTO_CHECK_RETRY_DELAYS_MS: readonly number[] = [2000, 5000];
const UPDATE_FETCH_TIMEOUT_MS = 10000;

export type UpdateCheckStatus = 'checking' | 'update-available' | 'up-to-date' | 'error';

export interface GitHubReleaseEntry {
  tag_name?: string;
  name?: string | null;
  html_url?: string;
  published_at?: string;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
}

export interface ReleaseNotesItem {
  tag: string;
  title: string;
  publishedDateLabel: string | null;
  notesMarkdown: string;
}

export interface UpdateCheckResult {
  status: Exclude<UpdateCheckStatus, 'checking'>;
  currentVersion: string;
  latestVersion?: string;
  rawTag?: string;
  releaseName?: string;
  releaseUrl?: string;
  publishedAt?: string;
  newerReleases?: ReleaseNotesItem[];
  pastReleases?: ReleaseNotesItem[];
  error?: string;
}

export function cleanVersion(v?: string | null): string {
  return (v || '').trim().replace(/^v/i, '');
}

export function formatVersionTag(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return /^v/i.test(trimmed) ? `v${trimmed.slice(1)}` : `v${trimmed}`;
}

export function parseSemVerParts(raw?: string | null): number[] | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0]
    .trim();
  if (!cleaned) return null;

  const segments = cleaned.split('.');
  const parsed: number[] = [];
  for (const part of segments) {
    if (!/^\d+$/.test(part)) return null;
    const num = Number.parseInt(part, 10);
    if (!Number.isFinite(num) || num < 0) return null;
    parsed.push(num);
  }
  return parsed.length > 0 ? parsed : null;
}

export function isVersionTag(tag?: string | null): boolean {
  if (!tag) return false;
  const trimmed = tag.trim();
  return /^v/i.test(trimmed) && parseSemVerParts(trimmed) !== null;
}

/**
 * Compares two semantic version strings numerically.
 * Returns 1 if v1 > v2, -1 if v1 < v2, or 0 if equal.
 */
export function compareVersions(v1: string, v2: string): -1 | 0 | 1 {
  const p1 = parseSemVerParts(v1) || cleanVersion(v1).split(/[-+]/)[0].split('.').map((n) => parseInt(n, 10) || 0);
  const p2 = parseSemVerParts(v2) || cleanVersion(v2).split(/[-+]/)[0].split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(p1.length, p2.length);

  for (let i = 0; i < len; i++) {
    const n1 = p1[i] || 0;
    const n2 = p2[i] || 0;
    if (n1 > n2) return 1;
    if (n1 < n2) return -1;
  }
  return 0;
}

export function isRemoteNewer(
  remoteTag?: string | null,
  currentVersionName?: string | null
): boolean {
  if (!isVersionTag(remoteTag)) return false;
  const remoteParts = parseSemVerParts(remoteTag);
  const currentParts = parseSemVerParts(currentVersionName);
  if (!remoteParts || !currentParts) return false;

  const len = Math.max(remoteParts.length, currentParts.length);
  for (let i = 0; i < len; i++) {
    const n1 = remoteParts[i] || 0;
    const n2 = currentParts[i] || 0;
    if (n1 > n2) return true;
    if (n1 < n2) return false;
  }
  return false;
}

export function formatReleaseDisplayTitle(
  rawName?: string | null,
  tagName?: string | null
): string {
  const trimmed = (rawName || '').trim();
  let cleaned = trimmed;

  const prefixMatch = trimmed.match(/^(?:GHCR[- ]Manager)\b/i);
  if (prefixMatch) {
    cleaned = trimmed
      .slice(prefixMatch[0].length)
      .replace(/^[\s\-\u2013\u2014:]+/, '')
      .trim();
  }

  if (cleaned) return cleaned;

  const versionNumber = cleanVersion(tagName);
  return versionNumber ? `Version ${versionNumber}` : 'Release';
}

const WHATS_NEW_HEADING_REGEX = /^##\s*What's New in Version.*$/im;
const DOWNLOADS_HEADING_REGEX = /^##\s*Downloads\b.*$/im;

export function extractReleaseNotes(body?: string | null): string {
  if (!body || !body.trim()) return 'No release notes available.';
  const normalized = body.replace(/\r\n/g, '\n');

  const startMatch = WHATS_NEW_HEADING_REGEX.exec(normalized);
  let section = startMatch ? normalized.slice(startMatch.index) : normalized;

  const endMatch = DOWNLOADS_HEADING_REGEX.exec(section);
  if (endMatch) {
    section = section.slice(0, endMatch.index);
  }

  let trimmed = section.trim();
  while (trimmed.endsWith('---')) {
    trimmed = trimmed.slice(0, -3).trimEnd();
  }
  return trimmed || 'No release notes available.';
}

export function formatPublishedDate(publishedAt?: string | null): string | null {
  if (!publishedAt) return null;
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function buildReleaseNotesItems(
  releases: readonly GitHubReleaseEntry[] | null | undefined
): ReleaseNotesItem[] {
  if (!Array.isArray(releases) || releases.length === 0) return [];

  return releases
    .filter(
      (r): r is GitHubReleaseEntry & { tag_name: string } =>
        !r.draft && isVersionTag(r.tag_name)
    )
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name))
    .map((release) => ({
      tag: formatVersionTag(release.tag_name),
      title: formatReleaseDisplayTitle(release.name, release.tag_name),
      publishedDateLabel: formatPublishedDate(release.published_at),
      notesMarkdown: extractReleaseNotes(release.body),
    }));
}

/**
 * Resolves update availability and preloaded release notes from a raw GitHub Releases payload.
 */
export function resolveUpdateCheckFromReleases(
  currentVersion: string,
  releases: readonly GitHubReleaseEntry[] | null | undefined
): UpdateCheckResult {
  const cleanCurrent = cleanVersion(currentVersion);

  if (!Array.isArray(releases) || releases.length === 0) {
    return {
      status: 'up-to-date',
      currentVersion: cleanCurrent,
      latestVersion: cleanCurrent,
      newerReleases: [],
      pastReleases: [],
    };
  }

  const validReleases = releases
    .filter(
      (r): r is GitHubReleaseEntry & { tag_name: string } =>
        !r.draft && isVersionTag(r.tag_name)
    )
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name));

  const pastReleases = buildReleaseNotesItems(validReleases);

  if (validReleases.length === 0) {
    return {
      status: 'up-to-date',
      currentVersion: cleanCurrent,
      latestVersion: cleanCurrent,
      newerReleases: [],
      pastReleases: [],
    };
  }

  const latest = validReleases[0];
  const latestClean = cleanVersion(latest.tag_name);
  const hasNewerVersion = isRemoteNewer(latest.tag_name, cleanCurrent);
  const newerReleases = hasNewerVersion
    ? pastReleases.filter((item) => isRemoteNewer(item.tag, cleanCurrent))
    : [];

  return {
    status: hasNewerVersion ? 'update-available' : 'up-to-date',
    currentVersion: cleanCurrent,
    latestVersion: latestClean,
    rawTag: formatVersionTag(latest.tag_name),
    releaseName: formatReleaseDisplayTitle(latest.name, latest.tag_name),
    releaseUrl:
      latest.html_url ||
      `https://github.com/${GITHUB_RELEASES_OWNER}/${GITHUB_RELEASES_REPO}/releases/tag/${encodeURIComponent(
        latest.tag_name
      )}`,
    publishedAt: latest.published_at || '',
    newerReleases,
    pastReleases,
  };
}

/**
 * Checks GitHub repository releases for a newer release with a strict v* SemVer tag.
 */
export async function checkForUpdates(currentVersion: string): Promise<UpdateCheckResult> {
  const cleanCurrent = cleanVersion(currentVersion);

  // Instant offline check if browser/device reports disconnected
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'error',
      currentVersion: cleanCurrent,
      error: 'No internet connection',
    };
  }

  let releases: GitHubReleaseEntry[] | null = null;

  // 1. In Electron Desktop: route through Main Process IPC (no CORS limits, direct network, cache-busted)
  if (
    typeof window !== 'undefined' &&
    window.electronAPI &&
    typeof window.electronAPI.checkForUpdates === 'function'
  ) {
    const ipcRes = await window.electronAPI.checkForUpdates();
    if (!ipcRes.ok) {
      return {
        status: 'error',
        currentVersion: cleanCurrent,
        error: ipcRes.error || 'Failed to check for updates',
      };
    }
    releases = (ipcRes.releases as GitHubReleaseEntry[]) || [];
  } else {
    // 2. Web / Capacitor Mobile Fallback: Simple GET with cache-busting query & timeout race
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      const timestamp = Date.now();
      const url = `https://api.github.com/repos/${GITHUB_RELEASES_OWNER}/${GITHUB_RELEASES_REPO}/releases?per_page=100&_t=${timestamp}`;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          const timeoutErr = new Error('Connection timed out');
          timeoutErr.name = 'TimeoutError';
          reject(timeoutErr);
        }, UPDATE_FETCH_TIMEOUT_MS);
      });

      const res = await Promise.race([
        fetch(url, {
          cache: 'no-store',
          headers: {
            Accept: 'application/vnd.github+json',
          },
          signal: controller.signal,
        }),
        timeoutPromise,
      ]);

      if (!res.ok) {
        throw new Error(`GitHub API returned status ${res.status}`);
      }

      releases = (await res.json()) as GitHubReleaseEntry[];
    } catch (err: unknown) {
      const errName = err instanceof Error ? err.name : '';
      const isTimeout = errName === 'AbortError' || errName === 'TimeoutError';
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const rawMsg = err instanceof Error ? err.message : String(err);
      let errorMessage = rawMsg || 'Failed to check for updates';
      if (isTimeout) {
        errorMessage = 'Connection timed out';
      } else if (isOffline || errorMessage === 'Failed to fetch') {
        errorMessage = 'Failed to fetch';
      }
      return {
        status: 'error',
        currentVersion: cleanCurrent,
        error: errorMessage,
      };
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  }

  return resolveUpdateCheckFromReleases(cleanCurrent, releases);
}

export interface AutoUpdateControllerOptions {
  performCheck: () => Promise<UpdateCheckResult>;
  isModalOpen: () => boolean;
  onUpdateAvailable: (result: UpdateCheckResult) => void;
  clockMs?: () => number;
  retryDelaysMs?: readonly number[];
}

export interface AutoUpdateController {
  checkOnForegroundIfNeeded: () => Promise<void>;
  cancelAutoCheck: () => void;
  recordManualCheckSuccess: () => void;
  recordDismissedVersion: (versionTag?: string | null) => void;
  dispose: () => void;
}

/**
 * Creates a resilient background/foreground update check controller with retry backoff,
 * 12-hour success / 60-second failure cooldowns, and session-scoped dismissal tracking.
 */
export function createAutoUpdateController(
  options: AutoUpdateControllerOptions
): AutoUpdateController {
  const {
    performCheck,
    isModalOpen,
    onUpdateAvailable,
    clockMs = () => Date.now(),
    retryDelaysMs = DEFAULT_AUTO_CHECK_RETRY_DELAYS_MS,
  } = options;

  let lastSuccessfulAutoCheckMs = 0;
  let lastFailedAutoCheckMs = 0;
  let dismissedVersionTag: string | null = null;
  let autoCheckInProgress = false;
  let runToken = 0;
  let cancelSleep: (() => void) | null = null;

  const cancellableWait = (ms: number, myToken: number): Promise<boolean> =>
    new Promise((resolve) => {
      if (myToken !== runToken) {
        resolve(false);
        return;
      }
      let settled = false;
      const finish = (completed: boolean) => {
        if (settled) return;
        settled = true;
        cancelSleep = null;
        clearTimeout(timer);
        resolve(completed);
      };
      const timer = setTimeout(() => finish(true), ms);
      cancelSleep = () => finish(false);
    });

  const cancelAutoCheck = () => {
    runToken += 1;
    if (cancelSleep) cancelSleep();
    autoCheckInProgress = false;
  };

  const checkOnForegroundIfNeeded = async () => {
    if (isModalOpen()) return;

    const now = clockMs();
    if (
      lastSuccessfulAutoCheckMs > 0 &&
      now - lastSuccessfulAutoCheckMs < AUTO_CHECK_SUCCESS_COOLDOWN_MS
    ) {
      return;
    }
    if (
      lastFailedAutoCheckMs > 0 &&
      now - lastFailedAutoCheckMs < AUTO_CHECK_FAILURE_COOLDOWN_MS
    ) {
      return;
    }
    if (autoCheckInProgress) return;

    autoCheckInProgress = true;
    const myToken = ++runToken;
    const maxAttempts = 1 + retryDelaysMs.length;

    try {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (myToken !== runToken || isModalOpen()) return;

        let succeeded = false;
        let result: UpdateCheckResult | null = null;
        try {
          result = await performCheck();
          if (result && result.status !== 'error') {
            succeeded = true;
          }
        } catch {
          succeeded = false;
        }

        if (myToken !== runToken) return;

        if (succeeded && result) {
          lastSuccessfulAutoCheckMs = clockMs();
          lastFailedAutoCheckMs = 0;
          const latestTag = formatVersionTag(result.rawTag || result.latestVersion || '');
          if (
            result.status === 'update-available' &&
            !isModalOpen() &&
            (!latestTag || dismissedVersionTag !== latestTag)
          ) {
            onUpdateAvailable(result);
          }
          return;
        }

        if (attempt < retryDelaysMs.length) {
          const waited = await cancellableWait(retryDelaysMs[attempt], myToken);
          if (!waited || myToken !== runToken) return;
        } else {
          lastFailedAutoCheckMs = clockMs();
        }
      }
    } finally {
      if (myToken === runToken) {
        autoCheckInProgress = false;
      }
    }
  };

  return {
    checkOnForegroundIfNeeded,
    cancelAutoCheck,
    recordManualCheckSuccess: () => {
      lastSuccessfulAutoCheckMs = clockMs();
      lastFailedAutoCheckMs = 0;
    },
    recordDismissedVersion: (versionTag?: string | null) => {
      const formatted = formatVersionTag(versionTag);
      if (formatted) {
        dismissedVersionTag = formatted;
      }
    },
    dispose: cancelAutoCheck,
  };
}
