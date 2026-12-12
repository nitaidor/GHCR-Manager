import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  FilePlus2,
  Folder,
  FolderSync,
  Github,
  HardDrive,
  Info,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Package,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import Header, { type AppSettings } from './components/Header';
import TabNav, { type ActiveTab } from './components/TabNav';
import SettingsModal from './components/SettingsModal';
import HelpModal from './components/HelpModal';
import AboutModal from './components/AboutModal';
import UpdateModal from './components/UpdateModal';
import SubfolderFileTree from './components/SubfolderFileTree';
import UploadVersionModal, {
  makeVersionStateKey,
} from './components/UploadVersionModal';
import SyncFolderReviewModal, {
  type SyncBatchItemPlan,
  type SyncRootSelectedItem,
} from './components/SyncFolderReviewModal';
import {
  VersionFileDetailsPanel,
  VersionInspectButton,
} from './components/VersionInspectButton';
import {
  buildAndPushOciImage,
  createUnlinkedPackagesRepo,
  deleteGitHubPackage,
  deletePackageVersion,
  deleteReplacedVersions,
  downloadAndExtractPackage,
  downloadAndExtractPackageToDiskDesktop,
  fetchGitHubAuthInfo,
  fetchLatestRepoIndex,
  fetchLivePackageState,
  filterUnlinkedContainerPackages,
  formatBytes,
  getPackageSettingsUrl,
  getVersionReferenceInfo,
  getVersionStateSignature,
  indexRecordToOciDetails,
  inspectPackageManifest,
  isUnlinkedPackagesRepo,
  listAllAccountContainerPackages,
  listPackageVersions,
  listPackagesForRepo,
  listUserRepositories,
  ociDetailsToIndexRecord,
  packageMatchesRepo,
  pollGitHubDeviceFlowToken,
  publishRepoIndexSnapshot,
  sortPackageVersionsNewestFirst,
  startGitHubDeviceFlow,
  summarizeAccountPackageCounts,
  UNLINKED_PACKAGES_REPO_ID,
  type AccountPackageCountsSummary,
  type DesktopStreamingInputFile,
  type GitHubPackageItem,
  type GitHubPackageVersion,
  type GitHubRepo,
  type GitHubUser,
  type LivePackageState,
  type OciPackageDetails,
  type PushProgressUpdate,
  type RepoIndexPayload,
  type RepoIndexVersionRecord,
} from './lib/github-oci';
import {
  mapWithConcurrency,
  scanBrowserDirectoryHandle,
  scanBrowserDirectoryForUpload,
  type DesktopCloseGuardMode,
  type DesktopRootFolderFileEntry,
  type DesktopRootFolderItem,
  type DesktopRootFolderScanResult,
  type UploadSelectionItem,
} from './lib/http';
import { isAbortError } from './lib/http';
import {
  formatDisplayDateTime,
  formatTimestampTag,
  getPackageLockKey,
  getRepoIndexDisplayTitle,
  getRepoIndexPackageName,
  isRepoIndexPackageName,
  REPO_INDEX_KEEP_VERSIONS,
  toOciImageName,
  truncateTagForDisplay,
  validateFilesSelectionName,
  type DateFormat,
} from './lib/naming';
import {
  acquireRepoIndexLock,
  acquireRepoLock,
  acquireRepoPackageLocks,
  resolveCanonicalOwnerLockRepo,
  type ActiveRepoLock,
  type ActiveRepoLockBundle,
  type RepoLockWaitInfo,
} from './lib/repo-lock';
import {
  createZipFromExtractedFiles,
  normalizeMemoryLimitError,
  summarizeArchiveEntries,
  type TarInputFile,
} from './lib/tar';
import {
  checkForUpdates,
  createAutoUpdateController,
  type AutoUpdateController,
  type UpdateCheckResult,
  type UpdateCheckStatus,
} from './lib/updater';
import pkg from '../package.json';

function isRepoSelectable(repo: GitHubRepo): boolean {
  return repo.hasCommits !== false && repo.permissions?.push !== false;
}

function formatFolderSummaryBadge(
  entries: ReadonlyArray<DesktopRootFolderFileEntry>,
  baseLabel: string
): string {
  const regularCount = entries.filter((e) => !e.isDirectory).length;
  const emptyDirCount = entries.filter((e) => e.isDirectory).length;
  if (regularCount === 0 && emptyDirCount === 0) {
    return `${baseLabel} (empty)`;
  }
  if (regularCount === 0) {
    return `${baseLabel} (${emptyDirCount} empty subfolder${
      emptyDirCount === 1 ? '' : 's'
    })`;
  }
  if (emptyDirCount > 0) {
    return `${baseLabel} (${regularCount} file${
      regularCount === 1 ? '' : 's'
    }, ${emptyDirCount} empty subfolder${emptyDirCount === 1 ? '' : 's'})`;
  }
  return `${baseLabel} (${regularCount} file${regularCount === 1 ? '' : 's'})`;
}

function formatExtractionNoticeText(
  regularFileCount: number,
  emptyFolderCount: number,
  displayLabel: string,
  outputPath?: string
): string {
  const destSuffix = outputPath ? ` to ${outputPath}` : '';
  if (regularFileCount > 0 && emptyFolderCount > 0) {
    return `Extracted ${regularFileCount} file(s) and ${emptyFolderCount} empty folder(s) from "${displayLabel}"${destSuffix}`;
  }
  if (regularFileCount === 0) {
    if (emptyFolderCount > 0) {
      return `Extracted ${emptyFolderCount} empty folder(s) from "${displayLabel}"${destSuffix}`;
    }
    return `Extracted empty folder from "${displayLabel}"${destSuffix}`;
  }
  return `Extracted ${regularFileCount} file(s) from "${displayLabel}"${destSuffix}`;
}

interface SyncItemStatus {
  state: 'idle' | 'uploading' | 'done' | 'skipped' | 'error';
  message?: string;
  percent?: number;
}

export interface SavedPatCredential {
  token: string;
  username: string;
  maskedSuffix: string;
  customName: string;
}

export interface SavedOAuthCredential {
  clientId: string;
  accessToken?: string;
  username: string;
  maskedSuffix: string;
  customName: string;
}

const STORAGE_ACTIVE_TOKEN_KEY = 'ghpm_active_session_token_v1';
const STORAGE_REPO_KEY = 'ghpm_selected_repo_id_v1';
const STORAGE_SAVED_PATS_KEY = 'ghpm_saved_pats_v1';
const STORAGE_SAVED_OAUTHS_KEY = 'ghpm_saved_oauths_v1';
const STORAGE_THEME_SETTINGS_KEY = 'ghpm_theme_settings_v1';

/**
 * Formats a PAT or Client ID into a compact masked suffix like "ghp_••••x9a2" or "Ov23••••4f1a"
 */
function formatMaskedSecret(secret: string): string {
  const clean = secret.trim();
  if (clean.length <= 8) return clean;
  const prefix = clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}••••${suffix}`;
}

const VALID_DATE_FORMATS: ReadonlyArray<DateFormat> = [
  'YYYY-MM-DD',
  'YY-MM-DD',
  'DD-MM-YYYY',
  'DD-MM-YY',
];

export default function App() {
  // --- Theme & Appearance State (Matches ShellAssist) ---
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_THEME_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.isDarkMode === 'boolean') return parsed.isDarkMode;
      }
    } catch {
      // ignore
    }
    return true;
  });

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_THEME_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          darkTheme: parsed.darkTheme || 'default',
          lightTheme: parsed.lightTheme || 'default',
          clockFormat: parsed.clockFormat === '24h' ? '24h' : '12h',
          dateFormat: VALID_DATE_FORMATS.includes(parsed.dateFormat)
            ? parsed.dateFormat
            : 'YYYY-MM-DD',
          uploadTransferMode:
            parsed.uploadTransferMode === 'chunked' ? 'chunked' : 'stream',
        };
      }
    } catch {
      // ignore
    }
    return {
      darkTheme: 'default',
      lightTheme: 'default',
      clockFormat: '12h',
      dateFormat: 'YYYY-MM-DD',
      uploadTransferMode: 'stream',
    };
  });

  // Header Menu & Modals State
  const [showMenu, setShowMenu] = useState<boolean>(false);
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);
  const [showUpdateModal, setShowUpdateModal] = useState<boolean>(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckStatus>('checking');
  const [updateData, setUpdateData] = useState<UpdateCheckResult | null>(null);
  const updateCheckSeqRef = useRef<number>(0);
  const showUpdateModalRef = useRef<boolean>(false);
  showUpdateModalRef.current = showUpdateModal;
  const autoUpdateControllerRef = useRef<AutoUpdateController | null>(null);
  if (!autoUpdateControllerRef.current) {
    autoUpdateControllerRef.current = createAutoUpdateController({
      performCheck: () => checkForUpdates(pkg.version),
      isModalOpen: () => showUpdateModalRef.current,
      onUpdateAvailable: (result) => {
        setUpdateData(result);
        setUpdateStatus('update-available');
        setShowUpdateModal(true);
      },
    });
  }

  // Background check for updates on app startup & foreground resume (12h success / 60s failure cooldown + 3 retries)
  useEffect(() => {
    const controller = autoUpdateControllerRef.current!;
    const startupTimer = setTimeout(() => {
      void controller.checkOnForegroundIfNeeded();
    }, 1500);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void controller.checkOnForegroundIfNeeded();
      }
    };
    const handleForegroundResume = () => {
      void controller.checkOnForegroundIfNeeded();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleForegroundResume);
    window.addEventListener('pageshow', handleForegroundResume);

    return () => {
      clearTimeout(startupTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleForegroundResume);
      window.removeEventListener('pageshow', handleForegroundResume);
      controller.dispose();
    };
  }, []);

  const handleCloseUpdateModal = () => {
    updateCheckSeqRef.current += 1;
    if (updateStatus === 'update-available' && updateData) {
      autoUpdateControllerRef.current?.recordDismissedVersion(
        updateData.rawTag || updateData.latestVersion
      );
    }
    setShowUpdateModal(false);
  };

  const handleCheckForUpdates = async () => {
    autoUpdateControllerRef.current?.cancelAutoCheck();
    const seq = ++updateCheckSeqRef.current;
    setUpdateStatus('checking');
    setUpdateData(null);
    setShowUpdateModal(true);

    try {
      const result = await checkForUpdates(pkg.version);
      if (updateCheckSeqRef.current !== seq) return;
      if (result.status !== 'error') {
        autoUpdateControllerRef.current?.recordManualCheckSuccess();
      }
      setUpdateData(result);
      setUpdateStatus(result.status);
    } catch (err: unknown) {
      if (updateCheckSeqRef.current !== seq) return;
      setUpdateData({
        status: 'error',
        currentVersion: pkg.version,
        error: err instanceof Error ? err.message : 'Failed to check for updates',
      });
      setUpdateStatus('error');
    }
  };

  // Sync theme classes onto <html> root element & save to localStorage
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove(
      'theme-terminal-green',
      'theme-terminal-red',
      'theme-light',
      'theme-monochrome'
    );
    if (!isDarkMode) {
      root.classList.add('theme-light');
      if (settings.lightTheme === 'monochrome') {
        root.classList.add('theme-monochrome');
      }
    } else {
      if (settings.darkTheme === 'green') {
        root.classList.add('theme-terminal-green');
      }
      if (settings.darkTheme === 'red') {
        root.classList.add('theme-terminal-red');
      }
    }

    localStorage.setItem(
      STORAGE_THEME_SETTINGS_KEY,
      JSON.stringify({ isDarkMode, ...settings })
    );

    // Synchronize native OS right-click context menus with app theme state (dark in 3 dark themes, light in 2 light themes)
    if (
      typeof window !== 'undefined' &&
      window.electronAPI &&
      typeof window.electronAPI.setNativeTheme === 'function'
    ) {
      window.electronAPI.setNativeTheme(isDarkMode ? 'dark' : 'light');
    }
  }, [isDarkMode, settings]);

  const isDesktopEnv =
    typeof window !== 'undefined' && Boolean(window.electronAPI?.isDesktop);

  // --- Saved Credentials State (Displayed on Sign-In screen below each option's textbox) ---
  const [savedPats, setSavedPats] = useState<SavedPatCredential[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SAVED_PATS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return [];
  });

  const [savedOAuths, setSavedOAuths] = useState<SavedOAuthCredential[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SAVED_OAUTHS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return [];
  });

  useEffect(() => {
    localStorage.setItem(STORAGE_SAVED_PATS_KEY, JSON.stringify(savedPats));
  }, [savedPats]);

  useEffect(() => {
    localStorage.setItem(STORAGE_SAVED_OAUTHS_KEY, JSON.stringify(savedOAuths));
  }, [savedOAuths]);

  // Keep saved credentials and appearance/transfer preferences in sync across open windows
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (!e.newValue) return;
      try {
        if (e.key === STORAGE_SAVED_PATS_KEY) {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setSavedPats(parsed);
        } else if (e.key === STORAGE_SAVED_OAUTHS_KEY) {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setSavedOAuths(parsed);
        } else if (e.key === STORAGE_THEME_SETTINGS_KEY) {
          const parsed = JSON.parse(e.newValue);
          if (parsed && typeof parsed === 'object') {
            if (typeof parsed.isDarkMode === 'boolean') {
              setIsDarkMode(parsed.isDarkMode);
            }
            setSettings({
              darkTheme: parsed.darkTheme || 'default',
              lightTheme: parsed.lightTheme || 'default',
              clockFormat: parsed.clockFormat === '24h' ? '24h' : '12h',
              dateFormat: VALID_DATE_FORMATS.includes(parsed.dateFormat)
                ? parsed.dateFormat
                : 'YYYY-MM-DD',
              uploadTransferMode:
                parsed.uploadTransferMode === 'chunked' ? 'chunked' : 'stream',
            });
          }
        }
      } catch {
        // ignore malformed cross-window storage payload
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Inline Rename state for Saved PATs & Saved OAuth Client IDs
  const [editingPatIndex, setEditingPatIndex] = useState<number | null>(null);
  const [editingPatNameInput, setEditingPatNameInput] = useState<string>('');
  const [editingOAuthIndex, setEditingOAuthIndex] = useState<number | null>(null);
  const [editingOAuthNameInput, setEditingOAuthNameInput] = useState<string>('');

  // --- Auth State ---
  const [tokenInput, setTokenInput] = useState<string>('');
  const [authToken, setAuthToken] = useState<string>('');
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [oauthScopes, setOauthScopes] = useState<string[] | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authTab, setAuthTab] = useState<'pat' | 'device'>('pat');

  // Device flow state
  const [oauthClientId, setOauthClientId] = useState<string>('');
  const [deviceFlowInfo, setDeviceFlowInfo] = useState<{
    device_code: string;
    user_code: string;
    verification_uri: string;
    interval: number;
  } | null>(null);
  const [devicePolling, setDevicePolling] = useState<boolean>(false);

  // Repositories state
  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [reposLoading, setReposLoading] = useState<boolean>(false);
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepo | null>(null);

  // Navigation tab
  const [activeTab, setActiveTab] = useState<ActiveTab>('upload-files');

  // --- TAB 1: Pick File(s) or Folder(s) state ---
  const [pickedItems, setPickedItems] = useState<UploadSelectionItem[]>([]);
  const [expandedUploadFolders, setExpandedUploadFolders] = useState<Set<number>>(
    new Set()
  );
  const [loadingUploadFolders, setLoadingUploadFolders] = useState<Set<number>>(
    new Set()
  );
  const [isScanningUploadDrop, setIsScanningUploadDrop] = useState<boolean>(false);
  const uploadScanSeqRef = useRef<number>(0);
  const uploadScanIdRef = useRef<string | null>(null);
  const uploadScanAbortRef = useRef<AbortController | null>(null);
  const [customImageName, setCustomImageName] = useState<string>('');
  const [uploadProgress, setUploadProgress] = useState<PushProgressUpdate | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<OciPackageDetails | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadFolderInputRef = useRef<HTMLInputElement | null>(null);
  const fileDragCounter = useRef<number>(0);
  const [isDraggingFiles, setIsDraggingFiles] = useState<boolean>(false);
  const [showUploadPickerPrompt, setShowUploadPickerPrompt] = useState<boolean>(false);
  const [showUploadVersionModal, setShowUploadVersionModal] = useState<boolean>(false);
  const [modalLookupLoading, setModalLookupLoading] = useState<boolean>(false);
  const [modalLookupError, setModalLookupError] = useState<string | null>(null);
  const [modalLivePkg, setModalLivePkg] = useState<GitHubPackageItem | null>(null);
  const [modalExistingVersions, setModalExistingVersions] = useState<GitHubPackageVersion[]>([]);
  const modalLookupSeqRef = useRef<number>(0);

  // --- TAB 2: Root Folder Sync state (Windows / Linux / macOS) ---
  const [rootScan, setRootScan] = useState<DesktopRootFolderScanResult | null>(null);
  const [selectedSyncIndices, setSelectedSyncIndices] = useState<Set<number>>(new Set());
  const [expandedSubfolders, setExpandedSubfolders] = useState<Set<number>>(new Set());
  const [loadingSubfolders, setLoadingSubfolders] = useState<Set<number>>(new Set());
  const [syncStatuses, setSyncStatuses] = useState<Record<number, SyncItemStatus>>({});
  const [isSyncingFolder, setIsSyncingFolder] = useState<boolean>(false);
  const [isScanningFolder, setIsScanningFolder] = useState<boolean>(false);
  const [isHoveringScanAbort, setIsHoveringScanAbort] = useState<boolean>(false);
  const scanSequenceRef = useRef<number>(0);
  const activeScanIdRef = useRef<string | null>(null);
  const scanAbortControllerRef = useRef<AbortController | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const fallbackFolderInputRef = useRef<HTMLInputElement | null>(null);
  const fallbackFileMapRef = useRef<Map<string, File>>(new Map());
  const [showSyncReviewModal, setShowSyncReviewModal] = useState<boolean>(false);
  const [syncReviewSelectedItems, setSyncReviewSelectedItems] = useState<
    SyncRootSelectedItem[]
  >([]);
  const [syncLookupLoading, setSyncLookupLoading] = useState<boolean>(false);
  const [syncLookupDoneCount, setSyncLookupDoneCount] = useState<number>(0);
  const [syncLookupTotalCount, setSyncLookupTotalCount] = useState<number>(0);
  const [syncLookupError, setSyncLookupError] = useState<string | null>(null);
  const [syncLiveStatesByIndex, setSyncLiveStatesByIndex] = useState<
    Record<number, LivePackageState>
  >({});
  const syncLookupSeqRef = useRef<number>(0);
  const [syncOverallProgress, setSyncOverallProgress] = useState<{
    current: number;
    total: number;
    message: string;
    percent: number;
  } | null>(null);
  const [syncModalError, setSyncModalError] = useState<string | null>(null);
  const [syncBatchSummary, setSyncBatchSummary] = useState<{
    syncedCount: number;
    skippedCount: number;
    replacedCount: number;
  } | null>(null);

  // --- TAB 3: Repo Packages state (Digest-keyed versions) ---
  const [repoPackages, setRepoPackages] = useState<GitHubPackageItem[]>([]);
  const [repoPackageCounts, setRepoPackageCounts] =
    useState<AccountPackageCountsSummary | null>(null);
  const unlinkedPackagesCount = repoPackageCounts?.unlinkedCount ?? 0;
  const isUnlinkedView = isUnlinkedPackagesRepo(selectedRepo);
  const unlinkedRepoOption = useMemo(
    () =>
      user && (unlinkedPackagesCount > 0 || isUnlinkedView)
        ? createUnlinkedPackagesRepo(user.login)
        : null,
    [user, unlinkedPackagesCount, isUnlinkedView]
  );
  const [packageSearch, setPackageSearch] = useState<string>('');
  const [packageVersionsMap, setPackageVersionsMap] = useState<
    Record<string, GitHubPackageVersion[]>
  >({});
  const [expandedVersionKeys, setExpandedVersionKeys] = useState<Set<string>>(new Set());
  const [packagesLoading, setPackagesLoading] = useState<boolean>(false);
  const [packagesError, setPackagesError] = useState<string | null>(null);
  const [inspectedByKey, setInspectedByKey] = useState<Record<string, OciPackageDetails>>({});
  const inspectedByKeyRef = useRef<Record<string, OciPackageDetails>>({});
  inspectedByKeyRef.current = inspectedByKey;
  const [indexingKeys, setIndexingKeys] = useState<Set<string>>(new Set());
  const [inspectingKey, setInspectingKey] = useState<string | null>(null);
  const [inspectProgress, setInspectProgress] = useState<number>(0);
  const inspectAbortRef = useRef<AbortController | null>(null);
  const refreshSeqRef = useRef<number>(0);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{
    message: string;
    percent: number;
  } | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const [deletingPkgName, setDeletingPkgName] = useState<string | null>(null);
  const [deletingVersionKey, setDeletingVersionKey] = useState<string | null>(null);
  const [confirmDeletePkg, setConfirmDeletePkg] = useState<GitHubPackageItem | null>(null);
  const [confirmDeleteVersion, setConfirmDeleteVersion] = useState<{
    pkg: GitHubPackageItem;
    version: GitHubPackageVersion;
  } | null>(null);
  const [extractConflict, setExtractConflict] = useState<{
    pkg: GitHubPackageItem;
    version: GitHubPackageVersion;
    vKey: string;
    displayLabel: string;
    details: OciPackageDetails;
    parentDir: string;
    folderName: string;
    suggestedName: string;
  } | null>(null);

  type InlineNotice = { type: 'success' | 'warning' | 'error'; text: string };
  const [repoIndexPkg, setRepoIndexPkg] = useState<GitHubPackageItem | null>(null);
  const [repoIndexVersions, setRepoIndexVersions] = useState<GitHubPackageVersion[]>([]);
  const repoIndexVersionsRef = useRef<GitHubPackageVersion[]>([]);
  repoIndexVersionsRef.current = repoIndexVersions;
  const [repoIndexEntries, setRepoIndexEntries] = useState<
    Record<string, RepoIndexVersionRecord>
  >({});
  const repoIndexEntriesRef = useRef<Record<string, RepoIndexVersionRecord>>({});
  repoIndexEntriesRef.current = repoIndexEntries;
  const repoIndexLoadedForRepoIdRef = useRef<number | null>(null);
  const repoIndexLatestDigestRef = useRef<string | null>(null);
  const repoIndexLoadPromiseRef = useRef<{
    repoId: number;
    promise: Promise<Record<string, RepoIndexVersionRecord>>;
  } | null>(null);
  const repoIndexRemoteCheckRef = useRef<{
    repoId: number;
    promise: Promise<Record<string, RepoIndexVersionRecord>>;
  } | null>(null);
  const repoIndexWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const repoIndexPendingCountRef = useRef<number>(0);
  const [repoIndexUpdating, setRepoIndexUpdating] = useState<boolean>(false);
  const [repoIndexNotice, setRepoIndexNotice] = useState<InlineNotice | null>(null);
  const [isRepoIndexExpanded, setIsRepoIndexExpanded] = useState<boolean>(false);
  const [closeBlockedMode, setCloseBlockedMode] = useState<
    Exclude<DesktopCloseGuardMode, 'none'> | null
  >(null);

  const isFinalizingIndex =
    repoIndexUpdating ||
    uploadProgress?.message === 'Updating repository file index...' ||
    syncOverallProgress?.message === 'Updating repository file index...';

  const closeGuardMode: DesktopCloseGuardMode = isFinalizingIndex
    ? 'index'
    : isSyncingFolder
      ? 'sync'
      : uploadProgress
        ? 'upload'
        : 'none';
  const closeGuardModeRef = useRef<DesktopCloseGuardMode>('none');
  closeGuardModeRef.current = closeGuardMode;
  const visibleCloseBlockedMode: Exclude<DesktopCloseGuardMode, 'none'> | null =
    closeBlockedMode && closeGuardMode !== 'none' ? closeGuardMode : null;

  const [deletedPkgTombstones, setDeletedPkgTombstones] = useState<
    Record<
      string,
      {
        pkg: GitHubPackageItem;
        index: number;
        message: string;
      }
    >
  >({});
  const [pkgNotices, setPkgNotices] = useState<Record<string, InlineNotice>>({});
  const [versionNotices, setVersionNotices] = useState<Record<string, InlineNotice>>({});

  // Lock background page scroll whenever any modal is open
  const isAnyModalOpen =
    showSettingsModal ||
    showHelpModal ||
    showAboutModal ||
    showUpdateModal ||
    showUploadPickerPrompt ||
    showUploadVersionModal ||
    showSyncReviewModal ||
    Boolean(extractConflict) ||
    Boolean(confirmDeletePkg) ||
    Boolean(confirmDeleteVersion) ||
    Boolean(visibleCloseBlockedMode);
  useEffect(() => {
    if (isAnyModalOpen) {
      document.documentElement.classList.add('modal-open');
    } else {
      document.documentElement.classList.remove('modal-open');
    }
    return () => {
      document.documentElement.classList.remove('modal-open');
    };
  }, [isAnyModalOpen]);

  useEffect(() => {
    if (!confirmDeletePkg && !confirmDeleteVersion && !extractConflict) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmDeletePkg(null);
        setConfirmDeleteVersion(null);
        setExtractConflict(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeletePkg, confirmDeleteVersion, extractConflict]);
  useEffect(() => {
    window.electronAPI?.setCloseGuardMode?.(closeGuardMode);
  }, [closeGuardMode]);

  useEffect(() => {
    return () => {
      window.electronAPI?.setCloseGuardMode?.('none');
    };
  }, []);

  useEffect(() => {
    const unsubscribe = window.electronAPI?.onCloseBlocked?.(() => {
      const liveMode = closeGuardModeRef.current;
      setCloseBlockedMode(liveMode === 'none' ? null : liveMode);
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (closeGuardMode === 'none') {
      setCloseBlockedMode(null);
    } else if (closeBlockedMode !== null && closeGuardMode !== closeBlockedMode) {
      setCloseBlockedMode(closeGuardMode);
    }
  }, [closeGuardMode, closeBlockedMode]);

  useEffect(() => {
    if (window.electronAPI?.isDesktop || closeGuardMode === 'none') return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [closeGuardMode]);

  useEffect(() => {
    if (!visibleCloseBlockedMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setCloseBlockedMode(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [visibleCloseBlockedMode]);

  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Auto sign-in if an active session token exists
  useEffect(() => {
    const activeSaved = localStorage.getItem(STORAGE_ACTIVE_TOKEN_KEY);
    if (activeSaved) {
      handleSignInWithToken(activeSaved, { source: 'restore' });
    }
  }, []);

  async function handleSignInWithToken(
    tokenToUse: string,
    opts?: { source?: 'pat' | 'oauth' | 'restore'; oauthClientId?: string }
  ) {
    const clean = tokenToUse.trim();
    if (!clean) {
      setAuthError('Please enter a GitHub token.');
      return;
    }
    setAuthLoading(true);
    setAuthError(null);
    try {
      const { user: ghUser, oauthScopes: reportedScopes } = await fetchGitHubAuthInfo(clean);
      if (reportedScopes !== null) {
        const missingScopes: string[] = [];
        if (!reportedScopes.includes('repo')) {
          missingScopes.push('repo (repository read/write)');
        }
        if (!reportedScopes.includes('write:packages')) {
          missingScopes.push('write:packages / read:packages (package read/write)');
        }
        if (missingScopes.length > 0) {
          throw new Error(
            `GitHub token is missing required scope(s): ${missingScopes.join(', ')}. Ensure both repository read/write ('repo') and packages read/write ('write:packages', 'read:packages') scopes are enabled.`
          );
        }
      }
      setUser(ghUser);
      setOauthScopes(reportedScopes);
      setAuthToken(clean);
      localStorage.setItem(STORAGE_ACTIVE_TOKEN_KEY, clean);

      // Save credential into the respective Saved Credentials list (<username>/ghp_••••xxxx)
      if (opts?.source === 'oauth' && opts.oauthClientId) {
        const cleanCid = opts.oauthClientId.trim();
        setSavedOAuths((prev) => {
          const existingIdx = prev.findIndex((item) => item.clientId === cleanCid);
          if (existingIdx >= 0) {
            const copy = [...prev];
            copy[existingIdx] = {
              ...copy[existingIdx],
              username: ghUser.login,
              accessToken: clean,
            };
            return copy;
          }
          return [
            {
              clientId: cleanCid,
              accessToken: clean,
              username: ghUser.login,
              maskedSuffix: formatMaskedSecret(cleanCid),
              customName: '',
            },
            ...prev,
          ];
        });
      } else if (opts?.source !== 'restore') {
        setSavedPats((prev) => {
          const existingIdx = prev.findIndex((item) => item.token === clean);
          if (existingIdx >= 0) {
            const copy = [...prev];
            copy[existingIdx] = {
              ...copy[existingIdx],
              username: ghUser.login,
            };
            return copy;
          }
          return [
            {
              token: clean,
              username: ghUser.login,
              maskedSuffix: formatMaskedSecret(clean),
              customName: '',
            },
            ...prev,
          ];
        });
      }

      setTokenInput('');
      setReposLoading(true);
      const userRepos = await listUserRepositories(clean);
      setRepos(userRepos);

      const allAccountPkgs = await listAllAccountContainerPackages(
        clean,
        ghUser.login,
        userRepos
      ).catch(() => null);
      if (allAccountPkgs) {
        setRepoPackageCounts(summarizeAccountPackageCounts(allAccountPkgs));
      } else {
        setRepoPackageCounts(null);
      }
      const unlinkedPkgs = allAccountPkgs
        ? filterUnlinkedContainerPackages(allAccountPkgs)
        : [];

      const savedRepoRaw = localStorage.getItem(STORAGE_REPO_KEY);
      const savedRepoId =
        savedRepoRaw !== null && savedRepoRaw !== '' ? Number(savedRepoRaw) : NaN;
      const unlinkedVirtualRepo =
        unlinkedPkgs.length > 0 ? createUnlinkedPackagesRepo(ghUser.login) : null;

      const matched =
        (savedRepoId === UNLINKED_PACKAGES_REPO_ID && unlinkedVirtualRepo) ||
        userRepos.find((r) => r.id === savedRepoId && isRepoSelectable(r)) ||
        userRepos.find(isRepoSelectable) ||
        unlinkedVirtualRepo ||
        null;
      setSelectedRepo(matched);
      if (isUnlinkedPackagesRepo(matched)) {
        setActiveTab('packages');
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : String(err));
      setUser(null);
      setOauthScopes(null);
      setAuthToken('');
      localStorage.removeItem(STORAGE_ACTIVE_TOKEN_KEY);
    } finally {
      setAuthLoading(false);
      setReposLoading(false);
    }
  }

  function handleSignOut() {
    handleCancelInspect();
    localStorage.removeItem(STORAGE_ACTIVE_TOKEN_KEY);
    setUser(null);
    setOauthScopes(null);
    setAuthToken('');
    setTokenInput('');
    setDeviceFlowInfo(null);
    setDevicePolling(false);
    setRepos([]);
    setSelectedRepo(null);
    setRepoPackages([]);
    setRepoPackageCounts(null);
    setPackageVersionsMap({});
    setInspectedByKey({});
    setIndexingKeys(new Set());
    setExpandedVersionKeys(new Set());
    setShowUploadVersionModal(false);
    setShowSyncReviewModal(false);
    setSyncBatchSummary(null);
    setConfirmDeletePkg(null);
    setConfirmDeleteVersion(null);
    setExtractConflict(null);
    setDeletedPkgTombstones({});
    setPkgNotices({});
    setVersionNotices({});
    setRepoIndexPkg(null);
    setRepoIndexVersions([]);
    repoIndexVersionsRef.current = [];
    setRepoIndexEntries({});
    setRepoIndexNotice(null);
    setIsRepoIndexExpanded(false);
    repoIndexLoadedForRepoIdRef.current = null;
    repoIndexLatestDigestRef.current = null;
    repoIndexLoadPromiseRef.current = null;
    repoIndexRemoteCheckRef.current = null;
  }

  // Saved PAT handlers
  function handleRenamePat(token: string, newCustomName: string) {
    setSavedPats((prev) =>
      prev.map((item) =>
        item.token === token ? { ...item, customName: newCustomName.trim() } : item
      )
    );
    setEditingPatIndex(null);
  }

  function handleDeletePat(tokenToDelete: string) {
    setSavedPats((prev) => prev.filter((item) => item.token !== tokenToDelete));
  }

  // Saved OAuth Client ID handlers
  function handleRenameOAuth(clientId: string, newCustomName: string) {
    setSavedOAuths((prev) =>
      prev.map((item) =>
        item.clientId === clientId
          ? { ...item, customName: newCustomName.trim() }
          : item
      )
    );
    setEditingOAuthIndex(null);
  }

  function handleDeleteOAuth(clientIdToDelete: string) {
    setSavedOAuths((prev) =>
      prev.filter((item) => item.clientId !== clientIdToDelete)
    );
  }

  async function handleSelectSavedOAuth(entry: SavedOAuthCredential) {
    setOauthClientId(entry.clientId);
    if (entry.accessToken) {
      try {
        await handleSignInWithToken(entry.accessToken, {
          source: 'oauth',
          oauthClientId: entry.clientId,
        });
        return;
      } catch {
        // Stored token expired or revoked; fall through to start Device Flow
      }
    }
    await handleStartDeviceFlowWithClientId(entry.clientId);
  }

  // OAuth Device Flow handlers
  async function handleStartDeviceFlowWithClientId(cid: string) {
    const clean = cid.trim();
    if (!clean) {
      setAuthError('Please enter your GitHub OAuth App Client ID.');
      return;
    }
    setAuthLoading(true);
    setAuthError(null);
    try {
      const info = await startGitHubDeviceFlow(clean);
      setDeviceFlowInfo(info);
      setDevicePolling(true);
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthLoading(false);
    }
  }

  useEffect(() => {
    if (!devicePolling || !deviceFlowInfo || !oauthClientId) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await pollGitHubDeviceFlowToken(
          oauthClientId,
          deviceFlowInfo.device_code
        );
        if (cancelled) return;
        if (res.status === 'success' && res.accessToken) {
          setDevicePolling(false);
          setDeviceFlowInfo(null);
          await handleSignInWithToken(res.accessToken, {
            source: 'oauth',
            oauthClientId,
          });
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setDevicePolling(false);
          setAuthError(err instanceof Error ? err.message : String(err));
        }
      }
    }, (deviceFlowInfo.interval || 5) * 1000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [devicePolling, deviceFlowInfo, oauthClientId]);

  // Silently refresh account package counts when opening App Settings
  useEffect(() => {
    if (!showSettingsModal || !authToken || !user) return;
    let cancelled = false;
    listAllAccountContainerPackages(authToken, user.login, repos)
      .then((allPkgs) => {
        if (!cancelled) {
          setRepoPackageCounts(summarizeAccountPackageCounts(allPkgs));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showSettingsModal, authToken, user, repos]);

  // Refresh packages when selectedRepo changes or when switching to Repo Packages tab
  useEffect(() => {
    if (selectedRepo && authToken && user) {
      handleCancelInspect();
      downloadAbortRef.current?.abort();
      if (isUnlinkedPackagesRepo(selectedRepo)) {
        setActiveTab('packages');
      }
      setExpandedVersionKeys(new Set());
      setConfirmDeletePkg(null);
      setConfirmDeleteVersion(null);
      setExtractConflict(null);
      setRepoIndexPkg(null);
      setRepoIndexVersions([]);
      repoIndexVersionsRef.current = [];
      setRepoIndexEntries({});
      setRepoIndexNotice(null);
      setIsRepoIndexExpanded(false);
      repoIndexLoadedForRepoIdRef.current = null;
      repoIndexLatestDigestRef.current = null;
      repoIndexLoadPromiseRef.current = null;
      repoIndexRemoteCheckRef.current = null;
      localStorage.setItem(STORAGE_REPO_KEY, String(selectedRepo.id));
      refreshPackages({ clearTransientNotices: true });
    }
  }, [selectedRepo, authToken, user]);

  useEffect(() => {
    if (activeTab === 'packages' && selectedRepo && authToken && user) {
      setExpandedVersionKeys(new Set());
      setIsRepoIndexExpanded(false);
      refreshPackages({ clearTransientNotices: true });
    }
  }, [activeTab]);

  function applyIndexEntriesToInspectedMap(
    rawMap: Record<string, RepoIndexVersionRecord>,
    liveVKeys?: Set<string>
  ) {
    const nextInspected: Record<string, OciPackageDetails> = {};
    for (const [k, rec] of Object.entries(rawMap)) {
      if (liveVKeys && !liveVKeys.has(k)) continue;
      nextInspected[k] = indexRecordToOciDetails(rec, '');
    }
    if (Object.keys(nextInspected).length === 0) return;
    setInspectedByKey((prev) => {
      const merged = { ...prev };
      for (const [k, det] of Object.entries(nextInspected)) {
        const existing = merged[k];
        if (!existing || existing.needsManualLoad || existing.files.length === 0) {
          merged[k] = det;
        }
      }
      return merged;
    });
  }

  async function ensureRepoIndexLoaded(
    repo: GitHubRepo,
    preloaded?: {
      pkg: GitHubPackageItem | null;
      versions: GitHubPackageVersion[];
      liveVKeys?: Set<string>;
    }
  ): Promise<Record<string, RepoIndexVersionRecord>> {
    if (!user || !authToken || isUnlinkedPackagesRepo(repo)) return {};
    if (!preloaded && repoIndexLoadedForRepoIdRef.current === repo.id) {
      return repoIndexEntriesRef.current;
    }
    if (
      !preloaded &&
      repoIndexLoadPromiseRef.current &&
      repoIndexLoadPromiseRef.current.repoId === repo.id
    ) {
      return await repoIndexLoadPromiseRef.current.promise;
    }

    const runLoad = async (): Promise<Record<string, RepoIndexVersionRecord>> => {
      try {
        const ociIndexPkgName = getRepoIndexPackageName(repo.name);
        let idxPkg = preloaded?.pkg ?? null;
        let idxVersions = preloaded?.versions ?? [];

        if (!preloaded) {
          const live = await fetchLivePackageState({
            githubToken: authToken,
            currentUserLogin: user.login,
            owner: repo.owner.login,
            ownerType: repo.owner.type,
            packageName: ociIndexPkgName,
          });
          idxPkg = live.packageItem;
          idxVersions = live.versions;
        }

        const sortedIdxVersions = sortPackageVersionsNewestFirst(idxVersions);
        setRepoIndexPkg(idxPkg);
        setRepoIndexVersions(sortedIdxVersions);
        repoIndexVersionsRef.current = sortedIdxVersions;

        if (!idxPkg || sortedIdxVersions.length === 0) {
          setRepoIndexEntries({});
          repoIndexLatestDigestRef.current = null;
          repoIndexLoadedForRepoIdRef.current = repo.id;
          return {};
        }

        const fetched = await fetchLatestRepoIndex({
          username: user.login,
          githubToken: authToken,
          owner: idxPkg.owner.login,
          packageName: idxPkg.name,
          versions: sortedIdxVersions,
        });

        if (fetched.latestVersion && fetched.indexDetails) {
          const idxVKey = makeVersionStateKey(idxPkg.name, fetched.latestVersion.name);
          setInspectedByKey((prev) => ({
            ...prev,
            [idxVKey]: fetched.indexDetails!,
          }));
        }

        const rawMap = fetched.payload?.versions || {};
        applyIndexEntriesToInspectedMap(rawMap, preloaded?.liveVKeys);
        setRepoIndexEntries(rawMap);
        repoIndexLatestDigestRef.current =
          fetched.latestVersion?.name || sortedIdxVersions[0]?.name || null;
        repoIndexLoadedForRepoIdRef.current = repo.id;
        return rawMap;
      } catch (err: unknown) {
        setRepoIndexNotice({
          type: 'warning',
          text: `Failed to load repository index: ${
            err instanceof Error ? err.message : String(err)
          }`,
        });
        return repoIndexEntriesRef.current;
      } finally {
        if (repoIndexLoadPromiseRef.current?.repoId === repo.id) {
          repoIndexLoadPromiseRef.current = null;
        }
      }
    };

    const promise = runLoad();
    repoIndexLoadPromiseRef.current = { repoId: repo.id, promise };
    return await promise;
  }

  function formatLockWaitLabel(info: RepoLockWaitInfo, fallbackPkg?: string): string {
    const pkgLabel = info.packageName || fallbackPkg;
    const waitSec = Math.max(1, Math.ceil(info.remainingMs / 1000));
    if (pkgLabel) {
      return `Waiting for ${info.holderOwner} (${info.operation} "${pkgLabel}") to release lock (~${waitSec}s lease)...`;
    }
    return `Waiting for ${info.holderOwner} (${info.operation}) to release repository index lock (~${waitSec}s lease)...`;
  }

  /**
   * Checks the latest GHCR Manager Index checkpoint digest on GitHub and downloads
   * index.json only if another PC pushed a newer checkpoint (or it isn't loaded yet).
   */
  async function syncRemoteRepoIndexIfChanged(
    repo: GitHubRepo
  ): Promise<Record<string, RepoIndexVersionRecord>> {
    if (!user || !authToken || isUnlinkedPackagesRepo(repo)) return {};

    if (
      repoIndexRemoteCheckRef.current &&
      repoIndexRemoteCheckRef.current.repoId === repo.id
    ) {
      return await repoIndexRemoteCheckRef.current.promise;
    }

    const runCheck = async (): Promise<Record<string, RepoIndexVersionRecord>> => {
      try {
        const ociIndexPkgName = getRepoIndexPackageName(repo.name);
        const live = await fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: repo.owner.login,
          ownerType: repo.owner.type,
          packageName: ociIndexPkgName,
        });

        const sortedIdxVersions = sortPackageVersionsNewestFirst(live.versions);
        const remoteLatestDigest = sortedIdxVersions[0]?.name || null;

        if (
          repoIndexLoadedForRepoIdRef.current === repo.id &&
          remoteLatestDigest === repoIndexLatestDigestRef.current
        ) {
          setRepoIndexPkg(live.packageItem);
          setRepoIndexVersions(sortedIdxVersions);
          repoIndexVersionsRef.current = sortedIdxVersions;
          return repoIndexEntriesRef.current;
        }

        return await ensureRepoIndexLoaded(repo, {
          pkg: live.packageItem,
          versions: sortedIdxVersions,
        });
      } catch {
        return await ensureRepoIndexLoaded(repo);
      } finally {
        if (repoIndexRemoteCheckRef.current?.repoId === repo.id) {
          repoIndexRemoteCheckRef.current = null;
        }
      }
    };

    const promise = runCheck();
    repoIndexRemoteCheckRef.current = { repoId: repo.id, promise };
    return await promise;
  }

  function enqueueRepoIndexMutation(opts: {
    repo: GitHubRepo;
    addOrUpdate?: Array<{
      pkgName: string;
      manifestDigest: string;
      details: OciPackageDetails;
    }>;
    removeKeys?: string[];
    removePkgNames?: string[];
  }): Promise<void> {
    if (isUnlinkedPackagesRepo(opts.repo)) {
      return Promise.resolve();
    }
    repoIndexPendingCountRef.current += 1;
    setRepoIndexUpdating(true);

    const task = repoIndexWriteQueueRef.current.then(async () => {
      setRepoIndexNotice(null);
      let indexLock: ActiveRepoLock | null = null;
      try {
        if (!user || !authToken) return;
        indexLock = await acquireRepoIndexLock({
          repo: opts.repo,
          githubToken: authToken,
          ownerLogin: user.login,
          onWaiting: (info) => {
            setRepoIndexNotice({
              type: 'warning',
              text: formatLockWaitLabel(info),
            });
          },
        });
        if (indexLock.hadToWait) {
          setRepoIndexNotice(null);
        }

        const baseEntries = {
          ...(await syncRemoteRepoIndexIfChanged(opts.repo)),
        };

        const rmPkgSet = new Set(
          (opts.removePkgNames || []).map((n) => n.toLowerCase())
        );
        if (rmPkgSet.size > 0) {
          for (const [k, rec] of Object.entries(baseEntries)) {
            if (rmPkgSet.has(rec.packageName.toLowerCase())) {
              delete baseEntries[k];
            }
          }
        }

        for (const rk of opts.removeKeys || []) {
          delete baseEntries[rk];
        }

        for (const item of opts.addOrUpdate || []) {
          if (isRepoIndexPackageName(item.pkgName) || !item.manifestDigest) continue;
          const vKey = makeVersionStateKey(item.pkgName, item.manifestDigest);
          baseEntries[vKey] = ociDetailsToIndexRecord(
            item.pkgName,
            item.manifestDigest,
            item.details
          );
        }

        const payload: RepoIndexPayload = {
          schemaVersion: 1,
          repoFullName: opts.repo.full_name,
          updatedAt: new Date().toISOString(),
          versions: baseEntries,
        };

        const canDelete =
          oauthScopes === null || oauthScopes.includes('delete:packages');

        const existingIndexTags = new Set<string>();
        for (const ver of repoIndexVersionsRef.current) {
          for (const tag of ver.metadata?.container?.tags || []) {
            if (tag) existingIndexTags.add(tag);
          }
        }

        const pushed = await publishRepoIndexSnapshot({
          username: user.login,
          githubToken: authToken,
          currentUserLogin: user.login,
          repo: opts.repo,
          payload,
          clockFormat: settings.clockFormat,
          dateFormat: settings.dateFormat,
          canDeletePackages: canDelete,
          existingTags: existingIndexTags,
          beforePublishManifest: () => indexLock!.verifyHeld(),
        });

        setRepoIndexEntries(baseEntries);
        repoIndexLatestDigestRef.current =
          pushed.indexDetails.manifestDigest || pushed.versions[0]?.name || null;
        repoIndexVersionsRef.current = pushed.versions;
        repoIndexLoadedForRepoIdRef.current = opts.repo.id;
        if (pushed.indexPackage) {
          setRepoIndexPkg(pushed.indexPackage);
          setRepoIndexVersions(pushed.versions);
          if (pushed.indexDetails.manifestDigest) {
            const idxKey = makeVersionStateKey(
              pushed.indexPackage.name,
              pushed.indexDetails.manifestDigest
            );
            setInspectedByKey((prev) => ({
              ...prev,
              [idxKey]: pushed.indexDetails,
            }));
          }
        }
      } catch (err: unknown) {
        setRepoIndexNotice({
          type: 'warning',
          text: `Failed to update repository index: ${
            err instanceof Error ? err.message : String(err)
          }`,
        });
      } finally {
        await indexLock?.release();
        repoIndexPendingCountRef.current = Math.max(
          0,
          repoIndexPendingCountRef.current - 1
        );
        if (repoIndexPendingCountRef.current === 0) {
          setRepoIndexUpdating(false);
        }
      }
    });

    repoIndexWriteQueueRef.current = task.catch(() => {});
    return task;
  }

  /**
   * Fetches manifest summaries (requiring Load Files on unindexed layers) for versions not already
   * populated from GHCR Manager Index.
   */
  async function indexVersionList(
    pkgName: string,
    ownerLogin: string,
    versions: GitHubPackageVersion[],
    knownIndexEntries?: Record<string, RepoIndexVersionRecord>
  ) {
    if (!user || !authToken || versions.length === 0) return;

    let indexMap = knownIndexEntries;
    if (
      !indexMap &&
      selectedRepo &&
      !isUnlinkedPackagesRepo(selectedRepo) &&
      repoIndexLoadedForRepoIdRef.current !== selectedRepo.id &&
      !isRepoIndexPackageName(pkgName)
    ) {
      indexMap = await ensureRepoIndexLoaded(selectedRepo);
    }

    const toFetch = versions.filter((v) => {
      const vKey = makeVersionStateKey(pkgName, v.name);
      const existing = inspectedByKeyRef.current[vKey];
      if (existing) return false;
      if (indexMap && indexMap[vKey]) return false;
      return true;
    });
    if (toFetch.length === 0) return;

    setIndexingKeys((prev) => {
      const next = new Set(prev);
      for (const v of toFetch) {
        next.add(makeVersionStateKey(pkgName, v.name));
      }
      return next;
    });

    for (const v of toFetch) {
      const vKey = makeVersionStateKey(pkgName, v.name);
      const info = getVersionReferenceInfo(v);
      inspectPackageManifest({
        username: user.login,
        githubToken: authToken,
        owner: ownerLogin,
        packageName: pkgName,
        tag: info.primaryTag || info.shortDigest,
        reference: info.inspectRef,
        forceLoadLayer: false,
      })
        .then((details) => {
          setInspectedByKey((prev) => ({
            ...prev,
            [vKey]: details,
          }));
        })
        .catch(() => {
          // ignore individual manifest background fetch errors
        })
        .finally(() => {
          setIndexingKeys((prev) => {
            const next = new Set(prev);
            next.delete(vKey);
            return next;
          });
        });
    }
  }

  async function refreshPackages(opts?: { clearTransientNotices?: boolean }) {
    if (!selectedRepo || !authToken || !user) return;
    if (opts?.clearTransientNotices) {
      setDeletedPkgTombstones({});
      setPkgNotices({});
      setVersionNotices({});
    }
    const seq = ++refreshSeqRef.current;
    setPackagesLoading(true);
    setPackagesError(null);
    try {
      if (isUnlinkedPackagesRepo(selectedRepo)) {
        setRepoIndexPkg(null);
        setRepoIndexVersions([]);
        repoIndexVersionsRef.current = [];
        setRepoIndexEntries({});

        const allPkgs = await listAllAccountContainerPackages(
          authToken,
          user.login,
          repos,
          { throwOnUserError: true }
        );
        if (refreshSeqRef.current !== seq) return;

        setRepoPackageCounts(summarizeAccountPackageCounts(allPkgs));
        const unlinked = filterUnlinkedContainerPackages(allPkgs);
        setRepoPackages(unlinked);

        const fetchedVersionsByPkg: Record<string, GitHubPackageVersion[]> = {};
        await Promise.all(
          unlinked.map(async (pkg) => {
            try {
              const versions = await listPackageVersions({
                githubToken: authToken,
                currentUserLogin: user.login,
                owner: pkg.owner.login,
                ownerType: pkg.owner.type,
                packageName: pkg.name,
              });
              if (refreshSeqRef.current !== seq) return;
              const lowerName = pkg.name.toLowerCase();
              fetchedVersionsByPkg[lowerName] = versions;
              setPackageVersionsMap((prev) => ({
                ...prev,
                [lowerName]: versions,
              }));
            } catch {
              // ignore individual version fetch failures
            }
          })
        );

        if (refreshSeqRef.current !== seq) return;

        for (const pkg of unlinked) {
          const versions = fetchedVersionsByPkg[pkg.name.toLowerCase()];
          if (versions && versions.length > 0) {
            void indexVersionList(pkg.name, pkg.owner.login, versions, {});
          }
        }
        return;
      }

      const { repoPackages: rawLinked, otherOwnerPackages: rawOthers } =
        await listPackagesForRepo(authToken, user.login, selectedRepo);
      if (refreshSeqRef.current !== seq) return;

      const hasOrgRepos = repos.some((r) => r.owner.type === 'Organization');
      if (
        selectedRepo.owner.login.toLowerCase() === user.login.toLowerCase() &&
        !hasOrgRepos
      ) {
        setRepoPackageCounts(summarizeAccountPackageCounts([...rawLinked, ...rawOthers]));
      } else {
        void listAllAccountContainerPackages(authToken, user.login, repos)
          .then((allPkgs) => {
            if (refreshSeqRef.current === seq) {
              setRepoPackageCounts(summarizeAccountPackageCounts(allPkgs));
            }
          })
          .catch(() => {});
      }

      const expectedIdxPkgName = getRepoIndexPackageName(
        selectedRepo.name
      ).toLowerCase();
      let matchedIndexPkg =
        rawLinked.find((p) => p.name.toLowerCase() === expectedIdxPkgName) ||
        rawOthers.find((p) => p.name.toLowerCase() === expectedIdxPkgName) ||
        null;
      let directIdxVersions: GitHubPackageVersion[] | null = null;

      if (!matchedIndexPkg) {
        const directIdx = await fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: selectedRepo.owner.login,
          ownerType: selectedRepo.owner.type,
          packageName: expectedIdxPkgName,
        }).catch(() => null);
        if (refreshSeqRef.current !== seq) return;
        if (directIdx?.exists && directIdx.packageItem) {
          matchedIndexPkg = directIdx.packageItem;
          directIdxVersions = directIdx.versions;
        }
      }

      const linked = rawLinked.filter((p) => !isRepoIndexPackageName(p.name));
      const others = rawOthers.filter((p) => !isRepoIndexPackageName(p.name));
      setRepoPackages(linked);

      let indexVersions: GitHubPackageVersion[] = directIdxVersions || [];
      const fetchedVersionsByPkg: Record<string, GitHubPackageVersion[]> = {};
      const liveLinkedVKeys = new Set<string>();
      const succeededLinkedPkgNames = new Set<string>();

      const fetchList: GitHubPackageItem[] = [
        ...(matchedIndexPkg && directIdxVersions === null ? [matchedIndexPkg] : []),
        ...linked,
      ];
      const linkedNameSet = new Set(linked.map((p) => p.name.toLowerCase()));
      const otherNameSet = new Set(others.map((p) => p.name.toLowerCase()));

      await Promise.all(
        fetchList.map(async (pkg) => {
          const isIdx =
            matchedIndexPkg && pkg.name.toLowerCase() === matchedIndexPkg.name.toLowerCase();
          try {
            const versions = await listPackageVersions({
              githubToken: authToken,
              currentUserLogin: user.login,
              owner: pkg.owner.login,
              ownerType: pkg.owner.type,
              packageName: pkg.name,
            });
            if (refreshSeqRef.current !== seq) return;
            if (isIdx) {
              indexVersions = versions;
            } else {
              const lowerName = pkg.name.toLowerCase();
              fetchedVersionsByPkg[lowerName] = versions;
              if (linkedNameSet.has(lowerName)) {
                succeededLinkedPkgNames.add(lowerName);
                for (const v of versions) {
                  liveLinkedVKeys.add(makeVersionStateKey(pkg.name, v.name));
                }
              }
              setPackageVersionsMap((prev) => ({
                ...prev,
                [lowerName]: versions,
              }));
            }
          } catch {
            // Leave out of succeededLinkedPkgNames so transient errors don't prune index entries
          }
        })
      );

      if (refreshSeqRef.current !== seq) return;

      // Verify any package in the loaded index that didn't appear in /user/packages yet
      const currentIndexMap = await ensureRepoIndexLoaded(selectedRepo, {
        pkg: matchedIndexPkg,
        versions: indexVersions,
      });

      if (refreshSeqRef.current !== seq) return;

      // Mark index packages that were returned in `others` (unlinked or linked to another repo)
      // as confirmed checked so stale entries are cleaned out of this repo's index.
      for (const rec of Object.values(currentIndexMap)) {
        const pkgLower = rec.packageName.toLowerCase();
        if (otherNameSet.has(pkgLower)) {
          succeededLinkedPkgNames.add(pkgLower);
        }
      }

      const missingFromListPkgNames = Array.from(
        new Set(
          Object.values(currentIndexMap)
            .map((rec) => rec.packageName.toLowerCase())
            .filter(
              (pkgLower) =>
                !linkedNameSet.has(pkgLower) &&
                !otherNameSet.has(pkgLower) &&
                !deletedPkgTombstones[pkgLower] &&
                !isRepoIndexPackageName(pkgLower)
            )
        )
      );

      if (missingFromListPkgNames.length > 0) {
        const directChecked = await Promise.all(
          missingFromListPkgNames.map(async (pkgLower) => {
            const live = await fetchLivePackageState({
              githubToken: authToken,
              currentUserLogin: user.login,
              owner: selectedRepo.owner.login,
              ownerType: selectedRepo.owner.type,
              packageName: pkgLower,
            }).catch(() => null);
            return { pkgLower, live };
          })
        );
        if (refreshSeqRef.current !== seq) return;

        for (const { pkgLower, live } of directChecked) {
          if (!live) continue;
          succeededLinkedPkgNames.add(pkgLower);
          if (
            live.exists &&
            live.packageItem &&
            packageMatchesRepo(live.packageItem, selectedRepo) &&
            live.versions.length > 0
          ) {
            linked.push(live.packageItem);
            linkedNameSet.add(pkgLower);
            fetchedVersionsByPkg[pkgLower] = live.versions;
            for (const v of live.versions) {
              liveLinkedVKeys.add(makeVersionStateKey(pkgLower, v.name));
            }
            setPackageVersionsMap((prev) => ({
              ...prev,
              [pkgLower]: live.versions,
            }));
          }
        }
        setRepoPackages([...linked]);
      }

      const nowMs = Date.now();
      const staleKeys = Object.entries(currentIndexMap)
        .filter(([k, rec]) => {
          const pkgLower = rec.packageName.toLowerCase();
          if (!succeededLinkedPkgNames.has(pkgLower) || liveLinkedVKeys.has(k)) {
            return false;
          }
          const createdMs = rec.createdAt ? Date.parse(rec.createdAt) : NaN;
          if (Number.isFinite(createdMs) && nowMs - createdMs < 60_000) {
            return false;
          }
          return true;
        })
        .map(([k]) => k);

      if (staleKeys.length > 0 && matchedIndexPkg) {
        void enqueueRepoIndexMutation({
          repo: selectedRepo,
          removeKeys: staleKeys,
        });
      }

      for (const pkg of linked) {
        const versions = fetchedVersionsByPkg[pkg.name.toLowerCase()];
        if (versions && versions.length > 0) {
          void indexVersionList(pkg.name, pkg.owner.login, versions, currentIndexMap);
        }
      }
    } catch (err: unknown) {
      if (refreshSeqRef.current === seq) {
        setPackagesError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (refreshSeqRef.current === seq) {
        setPackagesLoading(false);
      }
    }
  }

  // --- TAB 1: File & Folder selection & naming logic ---
  function handleAbortUploadScan() {
    uploadScanSeqRef.current += 1;
    if (uploadScanIdRef.current && window.electronAPI?.cancelFolderScan) {
      window.electronAPI.cancelFolderScan(uploadScanIdRef.current);
      uploadScanIdRef.current = null;
    }
    if (uploadScanAbortRef.current) {
      uploadScanAbortRef.current.abort();
      uploadScanAbortRef.current = null;
    }
    setIsScanningUploadDrop(false);
  }

  function handleUploadItemsAdded(incoming: UploadSelectionItem[]) {
    setShowUploadPickerPrompt(false);
    if (incoming.length === 0) return;

    setUploadError(null);
    setUploadSuccess(null);

    setPickedItems((prev) => {
      const updated = [...prev, ...incoming];
      if (updated.length === 1) {
        setCustomImageName(updated[0].name);
      } else if (prev.length <= 1 && updated.length > 1) {
        if (
          !customImageName ||
          (prev.length === 1 && customImageName === prev[0].name)
        ) {
          setCustomImageName('');
        }
      }
      return updated;
    });
  }

  function getNativeFilePath(file: File): string | undefined {
    return (
      window.electronAPI?.getPathForFile?.(file) ||
      (file as unknown as { path?: string }).path ||
      undefined
    );
  }

  function handleFilesAdded(newFiles: FileList | File[]) {
    setShowUploadPickerPrompt(false);
    const incomingFiles = Array.from(newFiles);
    if (incomingFiles.length === 0) return;

    const items: UploadSelectionItem[] = incomingFiles.map((f) => {
      const nativePath = getNativeFilePath(f);
      return {
        kind: 'file',
        name: f.name,
        fullPath: nativePath,
        size: f.size,
        mtime: Math.floor(f.lastModified / 1000),
        rawFile: nativePath ? undefined : f,
        files: [
          {
            fullPath: nativePath,
            relativePath: f.name,
            name: f.name,
            size: f.size,
            mtime: Math.floor(f.lastModified / 1000),
            rawFile: nativePath ? undefined : f,
          },
        ],
      };
    });

    handleUploadItemsAdded(items);
  }

  async function handlePickUploadFolders() {
    setShowUploadPickerPrompt(false);
    if (isScanningUploadDrop) return;
    setUploadError(null);
    const seq = ++uploadScanSeqRef.current;

    try {
      if (
        window.electronAPI?.pickDirectoriesForUpload &&
        window.electronAPI?.scanPathsForUpload
      ) {
        const dirPaths = await window.electronAPI.pickDirectoriesForUpload();
        if (!dirPaths || dirPaths.length === 0 || uploadScanSeqRef.current !== seq) {
          return;
        }
        const scanId = `upload-scan-${Date.now()}-${seq}`;
        uploadScanIdRef.current = scanId;
        setIsScanningUploadDrop(true);
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        const scannedItems = await window.electronAPI.scanPathsForUpload(
          dirPaths,
          scanId
        );
        if (uploadScanSeqRef.current !== seq) return;
        handleUploadItemsAdded(scannedItems);
        return;
      }

      if (typeof window.showDirectoryPicker === 'function') {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        if (uploadScanSeqRef.current !== seq) return;
        const abortCtrl = new AbortController();
        uploadScanAbortRef.current = abortCtrl;
        setIsScanningUploadDrop(true);
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        const item = await scanBrowserDirectoryForUpload(
          dirHandle,
          abortCtrl.signal
        );
        if (uploadScanSeqRef.current !== seq) return;
        handleUploadItemsAdded([item]);
        return;
      }

      uploadFolderInputRef.current?.click();
    } catch (err: unknown) {
      if (err instanceof Error && (err.name === 'AbortError' || err.message === 'SCAN_ABORTED')) {
        return;
      }
      if (uploadScanSeqRef.current === seq) {
        setUploadError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (uploadScanSeqRef.current === seq) {
        uploadScanIdRef.current = null;
        uploadScanAbortRef.current = null;
        setIsScanningUploadDrop(false);
      }
    }
  }

  async function handleUploadFallbackWebkitDirectory(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const rawFiles = Array.from(fileList);
    e.target.value = '';

    const seq = ++uploadScanSeqRef.current;
    const abortCtrl = new AbortController();
    uploadScanAbortRef.current = abortCtrl;
    setIsScanningUploadDrop(true);

    try {
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      let folderName = 'Selected Folder';
      let totalSize = 0;
      const entries: DesktopRootFolderFileEntry[] = [];

      for (let i = 0; i < rawFiles.length; i++) {
        if (abortCtrl.signal.aborted || uploadScanSeqRef.current !== seq) return;
        if (i > 0 && i % 40 === 0) {
          await new Promise((r) => setTimeout(r, 0));
          if (abortCtrl.signal.aborted || uploadScanSeqRef.current !== seq) return;
        }
        const file = rawFiles[i];
        const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
        const parts = rel.split('/').filter(Boolean);
        if (parts.length === 0) continue;
        folderName = parts[0];
        const insideParts = parts.slice(1);
        const relInside = insideParts.length > 0 ? insideParts.join('/') : file.name;
        const lastPart = insideParts[insideParts.length - 1] || file.name;
        if (lastPart === '.DS_Store' || lastPart === 'Thumbs.db') continue;

        const nativePath = getNativeFilePath(file);
        totalSize += file.size;
        entries.push({
          fullPath: nativePath,
          relativePath: relInside,
          name: lastPart,
          size: file.size,
          mtime: Math.floor(file.lastModified / 1000),
          rawFile: nativePath ? undefined : file,
        });
      }

      if (uploadScanSeqRef.current === seq && entries.length > 0) {
        handleUploadItemsAdded([
          {
            kind: 'folder',
            name: folderName,
            size: totalSize,
            files: entries,
          },
        ]);
      }
    } finally {
      if (uploadScanSeqRef.current === seq) {
        uploadScanAbortRef.current = null;
        setIsScanningUploadDrop(false);
      }
    }
  }

  function handleToggleUploadFolderExpand(idx: number) {
    if (expandedUploadFolders.has(idx)) {
      const next = new Set(expandedUploadFolders);
      next.delete(idx);
      setExpandedUploadFolders(next);
      return;
    }
    setLoadingUploadFolders((prev) => new Set(prev).add(idx));
    requestAnimationFrame(() => {
      setTimeout(() => {
        setExpandedUploadFolders((prev) => new Set(prev).add(idx));
        setLoadingUploadFolders((prev) => {
          const next = new Set(prev);
          next.delete(idx);
          return next;
        });
      }, 25);
    });
  }

  function handleRemovePickedItem(idx: number) {
    const next = pickedItems.filter((_, i) => i !== idx);
    setPickedItems(next);
    setExpandedUploadFolders(new Set());
    if (next.length === 1 && !customImageName.trim()) {
      setCustomImageName(next[0].name);
    } else if (next.length === 0) {
      setCustomImageName('');
    }
  }

  const fileNamingValidation = useMemo(() => {
    return validateFilesSelectionName(
      pickedItems.length,
      customImageName,
      pickedItems.length === 1 ? pickedItems[0].name : undefined
    );
  }, [pickedItems, customImageName]);

  async function readUploadEntryBytes(
    entry: DesktopRootFolderFileEntry
  ): Promise<Uint8Array> {
    if (entry.rawFile) {
      return new Uint8Array(await entry.rawFile.arrayBuffer());
    }
    if (entry.fileHandle) {
      const fileObj = await entry.fileHandle.getFile();
      return new Uint8Array(await fileObj.arrayBuffer());
    }
    if (entry.fullPath && window.electronAPI?.readFileBytes) {
      return await window.electronAPI.readFileBytes(entry.fullPath);
    }
    throw new Error(`Unable to read bytes for file: ${entry.relativePath}`);
  }

  async function runLivePackageCheckForModal(pkgName: string) {
    if (!selectedRepo || !user || !authToken || !pkgName) return;
    const seq = ++modalLookupSeqRef.current;
    setModalLookupLoading(true);
    setModalLookupError(null);
    setModalLivePkg(null);
    setModalExistingVersions([]);

    try {
      const [liveState, latestIndexMap] = await Promise.all([
        fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: selectedRepo.owner.login,
          ownerType: selectedRepo.owner.type,
          packageName: pkgName,
        }),
        syncRemoteRepoIndexIfChanged(selectedRepo),
      ]);
      if (modalLookupSeqRef.current !== seq) return;
      if (liveState.exists) {
        setModalLivePkg(liveState.packageItem);
        setModalExistingVersions(liveState.versions);
        void indexVersionList(
          pkgName,
          liveState.packageItem?.owner.login || selectedRepo.owner.login,
          liveState.versions,
          latestIndexMap
        );
      }
    } catch (err: unknown) {
      if (modalLookupSeqRef.current === seq) {
        setModalLookupError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (modalLookupSeqRef.current === seq) {
        setModalLookupLoading(false);
      }
    }
  }

  function handleOpenUploadVersionModal() {
    if (!selectedRepo || isUnlinkedPackagesRepo(selectedRepo) || !user || !authToken) return;
    if (!fileNamingValidation.valid) {
      setUploadError(fileNamingValidation.error || 'Invalid image name.');
      return;
    }
    setUploadError(null);
    setUploadSuccess(null);
    setShowUploadVersionModal(true);
    runLivePackageCheckForModal(fileNamingValidation.ociPackageName);
  }

  function handleCancelUpload() {
    uploadAbortRef.current?.abort();
  }

  async function handleExecuteVersionedUpload(opts: {
    tag: string;
    replaceVersions: GitHubPackageVersion[];
    isTagManuallyEdited: boolean;
  }) {
    if (!selectedRepo || isUnlinkedPackagesRepo(selectedRepo) || !user || !authToken) return;
    if (!fileNamingValidation.valid) {
      setUploadError(fileNamingValidation.error || 'Invalid image name.');
      return;
    }

    const targetPkgName = fileNamingValidation.ociPackageName;
    const sigBeforeLock = getVersionStateSignature(modalExistingVersions);

    const abortCtrl = new AbortController();
    uploadAbortRef.current = abortCtrl;
    let leaseLost = false;
    let pkgLock: ActiveRepoLock | null = null;
    setUploadError(null);
    setUploadSuccess(null);

    try {
      setUploadProgress({
        stage: 'authenticating',
        message: `Acquiring upload lock for "${targetPkgName}"...`,
        percent: 2,
      });

      const pkgLockRepo = resolveCanonicalOwnerLockRepo(
        repos,
        selectedRepo,
        modalLivePkg?.owner.login || selectedRepo.owner.login
      );
      pkgLock = await acquireRepoLock({
        repo: pkgLockRepo,
        githubToken: authToken,
        ownerLogin: user.login,
        lockKey: getPackageLockKey(targetPkgName),
        packageName: targetPkgName,
        operation: 'upload',
        signal: abortCtrl.signal,
        onWaiting: (info) =>
          setUploadProgress({
            stage: 'authenticating',
            message: formatLockWaitLabel(info, targetPkgName),
            percent: 2,
          }),
        onLeaseLost: () => {
          leaseLost = true;
          abortCtrl.abort();
        },
      });

      if (abortCtrl.signal.aborted) {
        throw new DOMException('Upload cancelled', 'AbortError');
      }

      setUploadProgress({
        stage: 'authenticating',
        message: 'Checking GitHub & repository index for latest updates...',
        percent: 4,
      });

      const [liveState, latestIndexMap] = await Promise.all([
        fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: selectedRepo.owner.login,
          ownerType: selectedRepo.owner.type,
          packageName: targetPkgName,
        }),
        syncRemoteRepoIndexIfChanged(selectedRepo),
      ]);

      if (abortCtrl.signal.aborted) {
        throw new DOMException('Upload cancelled', 'AbortError');
      }

      setModalLivePkg(liveState.packageItem);
      setModalExistingVersions(liveState.versions);
      if (liveState.exists && liveState.versions.length > 0) {
        void indexVersionList(
          targetPkgName,
          liveState.packageItem?.owner.login || selectedRepo.owner.login,
          liveState.versions,
          latestIndexMap
        );
      }

      const sigAfterLock = getVersionStateSignature(liveState.versions);
      if (sigAfterLock !== sigBeforeLock) {
        await pkgLock.release();
        pkgLock = null;
        setUploadError(
          `Another PC updated "${targetPkgName}" while you were waiting. The version list above has been refreshed - please review New vs Replace and your tag, then click Upload again.`
        );
        return;
      }

      const effectiveTag = opts.isTagManuallyEdited
        ? opts.tag
        : formatTimestampTag(new Date(), settings.clockFormat, settings.dateFormat);

      const replaceIdSet = new Set(opts.replaceVersions.map((v) => v.id));
      const hasUncheckedTagCollision = liveState.versions.some((v) => {
        if (replaceIdSet.has(v.id)) return false;
        return (v.metadata?.container?.tags || []).includes(effectiveTag);
      });
      if (hasUncheckedTagCollision) {
        await pkgLock.release();
        pkgLock = null;
        setUploadError(
          `Tag "${effectiveTag}" already exists on an existing version of "${targetPkgName}". Please enter a new tag or check Replace before uploading.`
        );
        return;
      }

      const isSingleFolderOnly =
        pickedItems.length === 1 && pickedItems[0].kind === 'folder';

      const usedTopLevelNames = new Set<string>();
      const pickUniqueTopLevelName = (rawName: string): string => {
        const clean = rawName.trim() || 'item';
        if (!usedTopLevelNames.has(clean.toLowerCase())) {
          usedTopLevelNames.add(clean.toLowerCase());
          return clean;
        }
        let idx = 1;
        while (true) {
          const dotIdx = clean.lastIndexOf('.');
          const candidate =
            dotIdx > 0
              ? `${clean.slice(0, dotIdx)} (${idx})${clean.slice(dotIdx)}`
              : `${clean} (${idx})`;
          if (!usedTopLevelNames.has(candidate.toLowerCase())) {
            usedTopLevelNames.add(candidate.toLowerCase());
            return candidate;
          }
          idx += 1;
        }
      };

      const pendingEntries: Array<{
        relativePath: string;
        mtime?: number;
        size: number;
        fullPath?: string;
        rawFile?: File;
        isDirectory?: boolean;
        entry: DesktopRootFolderFileEntry;
      }> = [];

      for (const item of pickedItems) {
        if (item.kind === 'file') {
          const entry = item.files[0];
          const topName = isSingleFolderOnly
            ? item.name
            : pickUniqueTopLevelName(item.name);
          pendingEntries.push({
            relativePath: topName,
            mtime: item.mtime,
            size: item.size,
            fullPath: entry?.fullPath || item.fullPath,
            rawFile: item.rawFile,
            entry,
          });
        } else if (item.files.length === 0) {
          const dirRelPath = isSingleFolderOnly
            ? '.'
            : pickUniqueTopLevelName(item.name);
          pendingEntries.push({
            relativePath: dirRelPath,
            mtime: item.mtime,
            size: 0,
            fullPath: item.fullPath,
            isDirectory: true,
            entry: {
              fullPath: item.fullPath,
              relativePath: dirRelPath,
              name: item.name,
              size: 0,
              mtime: item.mtime,
              isDirectory: true,
            },
          });
        } else {
          const topFolderName = isSingleFolderOnly
            ? ''
            : pickUniqueTopLevelName(item.name);
          for (const entry of item.files) {
            const archivePath = isSingleFolderOnly
              ? entry.relativePath
              : `${topFolderName}/${entry.relativePath}`;
            pendingEntries.push({
              relativePath: archivePath,
              mtime: entry.mtime,
              size: entry.isDirectory ? 0 : entry.size,
              fullPath: entry.fullPath,
              rawFile: entry.rawFile,
              isDirectory: Boolean(entry.isDirectory),
              entry,
            });
          }
        }
      }

      const canStreamDesktop =
        Boolean(window.electronAPI?.buildOciLayerFile) &&
        Boolean(window.electronAPI?.uploadBlobFromFile) &&
        pendingEntries.length > 0 &&
        pendingEntries.every((p) => Boolean(p.fullPath) || Boolean(p.isDirectory));

      let tarInputs: TarInputFile[] | undefined;
      let desktopFiles: DesktopStreamingInputFile[] | undefined;

      if (canStreamDesktop) {
        desktopFiles = pendingEntries.map((p) => ({
          fullPath: p.fullPath || '',
          relativePath: p.relativePath,
          size: p.isDirectory ? 0 : p.size,
          mtime: p.mtime,
          ...(p.isDirectory ? { isDirectory: true } : {}),
        }));
      } else {
        tarInputs = [];
        try {
          for (const p of pendingEntries) {
            if (abortCtrl.signal.aborted) {
              throw new DOMException('Upload cancelled', 'AbortError');
            }
            if (p.isDirectory) {
              tarInputs.push({
                relativePath: p.relativePath,
                data: new Uint8Array(0),
                mtime: p.mtime,
                isDirectory: true,
              });
              continue;
            }
            const bytes = p.rawFile
              ? new Uint8Array(await p.rawFile.arrayBuffer())
              : await readUploadEntryBytes(p.entry);
            tarInputs.push({
              relativePath: p.relativePath,
              data: bytes,
              mtime: p.mtime,
            });
          }
        } catch (err) {
          throw normalizeMemoryLimitError(err, 'upload');
        }
      }

      const details = await buildAndPushOciImage({
        username: user.login,
        githubToken: authToken,
        repo: selectedRepo,
        rawImageName: fileNamingValidation.effectiveRawName,
        tag: effectiveTag,
        mode:
          pickedItems.length === 1 && pickedItems[0].kind === 'file'
            ? 'single-file'
            : 'multi-file',
        files: tarInputs,
        desktopFiles,
        uploadTransferMode: settings.uploadTransferMode,
        beforePublishManifest: () => pkgLock!.verifyHeld(),
        signal: abortCtrl.signal,
        onProgress: (p) => setUploadProgress(p),
      });

      const pkgKey = details.packageName.toLowerCase();
      setDeletedPkgTombstones((prev) => {
        if (!prev[pkgKey]) return prev;
        const next = { ...prev };
        delete next[pkgKey];
        return next;
      });
      setPkgNotices((prev) => {
        if (!prev[pkgKey]) return prev;
        const next = { ...prev };
        delete next[pkgKey];
        return next;
      });

      if (details.manifestDigest) {
        const vKey = makeVersionStateKey(details.packageName, details.manifestDigest);
        setInspectedByKey((prev) => ({
          ...prev,
          [vKey]: details,
        }));
      }

      // Delete checked old versions ONLY after the new image push succeeded
      let deleteErrors: string[] = [];
      const deletedVersionKeys: string[] = [];
      if (opts.replaceVersions.length > 0) {
        await pkgLock.verifyHeld();
        const pkgOwnerLogin =
          modalLivePkg?.owner.login || selectedRepo.owner.login;
        const pkgOwnerType =
          modalLivePkg?.owner.type || selectedRepo.owner.type;

        setUploadProgress({
          stage: 'publishing-manifest',
          message: `Removing ${opts.replaceVersions.length} replaced version(s)...`,
          percent: 96,
        });

        deleteErrors = await deleteReplacedVersions({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: pkgOwnerLogin,
          ownerType: pkgOwnerType,
          packageName: details.packageName,
          newManifestDigest: details.manifestDigest,
          targets: opts.replaceVersions,
          onDeleted: (ver) =>
            deletedVersionKeys.push(makeVersionStateKey(details.packageName, ver.name)),
        });
      }

      if (details.manifestDigest) {
        setUploadProgress({
          stage: 'publishing-manifest',
          message: 'Updating repository file index...',
          percent: 98,
        });
        await enqueueRepoIndexMutation({
          repo: selectedRepo,
          addOrUpdate: [
            {
              pkgName: details.packageName,
              manifestDigest: details.manifestDigest,
              details,
            },
          ],
          removeKeys: deletedVersionKeys,
        });
      }

      await pkgLock?.release();
      pkgLock = null;
      if (uploadAbortRef.current === abortCtrl) {
        uploadAbortRef.current = null;
      }
      setUploadProgress(null);

      setUploadSuccess(details);
      if (deleteErrors.length > 0) {
        setUploadError(
          `Uploaded ${details.packageName}:${details.tag}, but failed to remove ${deleteErrors.length} old version(s): ${deleteErrors.join('; ')}`
        );
      }
      setPickedItems([]);
      setExpandedUploadFolders(new Set());
      setLoadingUploadFolders(new Set());
      setCustomImageName('');
      setShowUploadVersionModal(false);
      void refreshPackages();
    } catch (err: unknown) {
      if (leaseLost) {
        setUploadError(
          'Upload aborted because this device lost its upload lock after being inactive or disconnected. Please try again.'
        );
      } else if (isAbortError(err)) {
        setUploadError('Upload cancelled.');
      } else {
        setUploadError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      await pkgLock?.release();
      if (uploadAbortRef.current === abortCtrl) {
        uploadAbortRef.current = null;
      }
      setUploadProgress(null);
    }
  }

  // --- TAB 2: Root Folder Sync handlers (Windows, Linux, macOS) ---
  function handleAbortScan() {
    scanSequenceRef.current += 1;
    if (activeScanIdRef.current && window.electronAPI?.cancelFolderScan) {
      window.electronAPI.cancelFolderScan(activeScanIdRef.current);
      activeScanIdRef.current = null;
    }
    if (scanAbortControllerRef.current) {
      scanAbortControllerRef.current.abort();
      scanAbortControllerRef.current = null;
    }
    setIsScanningFolder(false);
    setIsHoveringScanAbort(false);
  }

  function handleRemoveRootFolder() {
    handleAbortScan();
    setRootScan(null);
    setSelectedSyncIndices(new Set());
    setExpandedSubfolders(new Set());
    setLoadingSubfolders(new Set());
    setSyncStatuses({});
    setSyncBatchSummary(null);
    setShowSyncReviewModal(false);
    setSyncError(null);
    fallbackFileMapRef.current.clear();
  }

  function handleToggleSubfolderExpand(idx: number) {
    if (expandedSubfolders.has(idx)) {
      const next = new Set(expandedSubfolders);
      next.delete(idx);
      setExpandedSubfolders(next);
      return;
    }
    setLoadingSubfolders((prev) => new Set(prev).add(idx));
    requestAnimationFrame(() => {
      setTimeout(() => {
        setExpandedSubfolders((prev) => new Set(prev).add(idx));
        setLoadingSubfolders((prev) => {
          const next = new Set(prev);
          next.delete(idx);
          return next;
        });
      }, 25);
    });
  }

  async function handlePickRootFolder() {
    if (isScanningFolder || isSyncingFolder) return;
    setSyncError(null);
    const seq = ++scanSequenceRef.current;

    try {
      if (
        window.electronAPI?.pickDirectoryPath &&
        window.electronAPI?.rescanRootFolder
      ) {
        const chosenPath = await window.electronAPI.pickDirectoryPath();
        if (!chosenPath || scanSequenceRef.current !== seq) return;

        const scanId = `root-scan-${Date.now()}-${seq}`;
        activeScanIdRef.current = scanId;
        setIsScanningFolder(true);
        setIsHoveringScanAbort(false);
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

        const scan = await window.electronAPI.rescanRootFolder(chosenPath, scanId);
        if (scanSequenceRef.current !== seq) return;
        if (scan) {
          applyRootScan(scan);
        }
        return;
      }

      if (window.electronAPI?.pickRootFolder) {
        setIsScanningFolder(true);
        const scan = await window.electronAPI.pickRootFolder();
        if (scanSequenceRef.current !== seq) return;
        if (scan) {
          applyRootScan(scan);
        }
        return;
      }

      if (typeof window.showDirectoryPicker === 'function') {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        if (scanSequenceRef.current !== seq) return;
        const abortCtrl = new AbortController();
        scanAbortControllerRef.current = abortCtrl;
        setIsScanningFolder(true);
        setIsHoveringScanAbort(false);
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

        const scan = await scanBrowserDirectoryHandle(
          dirHandle,
          abortCtrl.signal
        );
        if (scanSequenceRef.current !== seq) return;
        applyRootScan(scan);
        return;
      }

      fallbackFolderInputRef.current?.click();
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        (err.name === 'AbortError' || err.message === 'SCAN_ABORTED')
      ) {
        return;
      }
      if (scanSequenceRef.current === seq) {
        setSyncError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (scanSequenceRef.current === seq) {
        activeScanIdRef.current = null;
        scanAbortControllerRef.current = null;
        setIsScanningFolder(false);
        setIsHoveringScanAbort(false);
      }
    }
  }

  async function handleFallbackWebkitDirectory(
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const rawFiles = Array.from(fileList);
    e.target.value = '';

    const seq = ++scanSequenceRef.current;
    const abortCtrl = new AbortController();
    scanAbortControllerRef.current = abortCtrl;
    setIsScanningFolder(true);
    setIsHoveringScanAbort(false);

    try {
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      fallbackFileMapRef.current.clear();
      const rootFiles: DesktopRootFolderItem[] = [];
      const subFoldersMap = new Map<string, DesktopRootFolderItem>();
      let detectedRootName = 'Selected Folder';

      for (let i = 0; i < rawFiles.length; i++) {
        if (abortCtrl.signal.aborted || scanSequenceRef.current !== seq) return;
        if (i > 0 && i % 40 === 0) {
          await new Promise((r) => setTimeout(r, 0));
          if (abortCtrl.signal.aborted || scanSequenceRef.current !== seq) return;
        }
        const file = rawFiles[i];
        const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
        const parts = rel.split('/').filter(Boolean);
        if (parts.length === 0) continue;

        detectedRootName = parts[0];
        const insideRootParts = parts.slice(1);
        if (insideRootParts.length === 0) continue;

        const lastPart = insideRootParts[insideRootParts.length - 1];
        if (lastPart === '.DS_Store' || lastPart === 'Thumbs.db') continue;

        if (insideRootParts.length === 1) {
          const fileName = insideRootParts[0];
          const mapKey = `root-file:${fileName}`;
          fallbackFileMapRef.current.set(mapKey, file);
          rootFiles.push({
            kind: 'root-file',
            name: fileName,
            size: file.size,
            mtime: Math.floor(file.lastModified / 1000),
            files: [
              {
                fullPath: mapKey,
                relativePath: fileName,
                name: fileName,
                size: file.size,
                mtime: Math.floor(file.lastModified / 1000),
              },
            ],
          });
        } else {
          const subFolderName = insideRootParts[0];
          const pathInsideSubFolder = insideRootParts.slice(1).join('/');
          const mapKey = `subfolder:${subFolderName}/${pathInsideSubFolder}`;
          fallbackFileMapRef.current.set(mapKey, file);

          let group = subFoldersMap.get(subFolderName);
          if (!group) {
            group = {
              kind: 'root-subfolder',
              name: subFolderName,
              size: 0,
              files: [],
            };
            subFoldersMap.set(subFolderName, group);
          }
          group.size += file.size;
          group.files.push({
            fullPath: mapKey,
            relativePath: pathInsideSubFolder,
            name: lastPart,
            size: file.size,
            mtime: Math.floor(file.lastModified / 1000),
          });
        }
      }

      if (scanSequenceRef.current === seq) {
        const items = [...rootFiles, ...Array.from(subFoldersMap.values())];
        applyRootScan({
          rootFolderPath: detectedRootName,
          rootFolderName: detectedRootName,
          items,
        });
      }
    } finally {
      if (scanSequenceRef.current === seq) {
        scanAbortControllerRef.current = null;
        setIsScanningFolder(false);
        setIsHoveringScanAbort(false);
      }
    }
  }

  function applyRootScan(scan: DesktopRootFolderScanResult) {
    setRootScan(scan);
    setSelectedSyncIndices(new Set(scan.items.map((_, idx) => idx)));
    setExpandedSubfolders(new Set());
    setLoadingSubfolders(new Set());
    setSyncStatuses({});
    setSyncBatchSummary(null);
  }

  async function handleRescanRootFolder() {
    if (isSyncingFolder) return;
    if (isScanningFolder) {
      handleAbortScan();
      return;
    }
    if (!rootScan) return;

    setSyncError(null);
    const seq = ++scanSequenceRef.current;
    const scanId = `root-scan-${Date.now()}-${seq}`;
    activeScanIdRef.current = scanId;
    const abortCtrl = new AbortController();
    scanAbortControllerRef.current = abortCtrl;
    setIsScanningFolder(true);
    setIsHoveringScanAbort(false);

    try {
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      if (window.electronAPI?.rescanRootFolder && rootScan.rootFolderPath) {
        const updated = await window.electronAPI.rescanRootFolder(
          rootScan.rootFolderPath,
          scanId
        );
        if (scanSequenceRef.current !== seq) return;
        applyRootScan(updated);
      } else if (rootScan.dirHandle) {
        const updated = await scanBrowserDirectoryHandle(
          rootScan.dirHandle,
          abortCtrl.signal
        );
        if (scanSequenceRef.current !== seq) return;
        applyRootScan(updated);
      }
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        (err.name === 'AbortError' || err.message === 'SCAN_ABORTED')
      ) {
        return;
      }
      if (scanSequenceRef.current === seq) {
        setSyncError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (scanSequenceRef.current === seq) {
        activeScanIdRef.current = null;
        scanAbortControllerRef.current = null;
        setIsScanningFolder(false);
        setIsHoveringScanAbort(false);
      }
    }
  }

  async function readRootSyncItemFiles(
    item: DesktopRootFolderItem
  ): Promise<TarInputFile[]> {
    if (item.kind === 'root-subfolder' && item.files.length === 0) {
      return [
        {
          relativePath: '.',
          data: new Uint8Array(0),
          mtime: item.mtime,
          isDirectory: true,
        },
      ];
    }

    const result: TarInputFile[] = [];
    for (const entry of item.files) {
      if (entry.isDirectory) {
        result.push({
          relativePath: entry.relativePath,
          data: new Uint8Array(0),
          mtime: entry.mtime,
          isDirectory: true,
        });
        continue;
      }

      let bytes: Uint8Array;
      if (entry.fileHandle) {
        const fileObj = await entry.fileHandle.getFile();
        bytes = new Uint8Array(await fileObj.arrayBuffer());
      } else if (
        entry.fullPath &&
        fallbackFileMapRef.current.has(entry.fullPath)
      ) {
        const fileObj = fallbackFileMapRef.current.get(entry.fullPath)!;
        bytes = new Uint8Array(await fileObj.arrayBuffer());
      } else if (entry.fullPath && window.electronAPI?.readFileBytes) {
        bytes = await window.electronAPI.readFileBytes(entry.fullPath);
      } else {
        throw new Error(`Unable to read bytes for file: ${entry.relativePath}`);
      }

      result.push({
        relativePath: entry.relativePath,
        data: bytes,
        mtime: entry.mtime,
      });
    }
    return result;
  }

  async function runLiveLookupForSyncModal(itemsList: SyncRootSelectedItem[]) {
    if (!selectedRepo || !user || !authToken || itemsList.length === 0) return;
    const seq = ++syncLookupSeqRef.current;
    setSyncLookupLoading(true);
    setSyncLookupError(null);
    setSyncLiveStatesByIndex({});
    setSyncLookupDoneCount(0);

    // Deduplicate normalized package names before querying GitHub API
    const uniquePkgNames = Array.from(new Set(itemsList.map((entry) => entry.ociName)));
    setSyncLookupTotalCount(uniquePkgNames.length);

    try {
      const remoteIndexPromise = syncRemoteRepoIndexIfChanged(selectedRepo);
      const statesByPkgName: Record<string, LivePackageState> = {};
      await mapWithConcurrency(uniquePkgNames, 4, async (pkgName) => {
        if (syncLookupSeqRef.current !== seq) return;
        const liveState = await fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: selectedRepo.owner.login,
          ownerType: selectedRepo.owner.type,
          packageName: pkgName,
        });
        if (syncLookupSeqRef.current !== seq) return;
        statesByPkgName[pkgName] = liveState;
        setSyncLookupDoneCount((prev) => prev + 1);
        if (liveState.exists && liveState.versions.length > 0) {
          const latestIndexMap = await remoteIndexPromise;
          if (syncLookupSeqRef.current !== seq) return;
          void indexVersionList(
            pkgName,
            liveState.packageItem?.owner.login || selectedRepo.owner.login,
            liveState.versions,
            latestIndexMap
          );
        }
      });

      if (syncLookupSeqRef.current !== seq) return;
      const byIndex: Record<number, LivePackageState> = {};
      for (const entry of itemsList) {
        if (statesByPkgName[entry.ociName]) {
          byIndex[entry.idx] = statesByPkgName[entry.ociName];
        }
      }
      setSyncLiveStatesByIndex(byIndex);
    } catch (err: unknown) {
      if (syncLookupSeqRef.current === seq) {
        setSyncLookupError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (syncLookupSeqRef.current === seq) {
        setSyncLookupLoading(false);
      }
    }
  }

  function handleOpenSyncReviewModal() {
    if (!rootScan || !selectedRepo || isUnlinkedPackagesRepo(selectedRepo) || !user || !authToken) return;
    const indicesToSync = Array.from(selectedSyncIndices).sort((a, b) => a - b);
    if (indicesToSync.length === 0) {
      setSyncError('Please select at least one item in the root folder to sync.');
      return;
    }

    const itemsList: SyncRootSelectedItem[] = [];
    for (const idx of indicesToSync) {
      const item = rootScan.items[idx];
      if (!item) continue;
      itemsList.push({
        idx,
        item,
        ociName: toOciImageName(item.name),
      });
    }

    if (itemsList.length === 0) return;
    setSyncError(null);
    setSyncModalError(null);
    setSyncBatchSummary(null);
    setSyncReviewSelectedItems(itemsList);
    setShowSyncReviewModal(true);
    runLiveLookupForSyncModal(itemsList);
  }

  function handleCancelSync() {
    syncAbortRef.current?.abort();
  }

  async function handleExecuteBatchSync(plans: SyncBatchItemPlan[]) {
    if (!selectedRepo || isUnlinkedPackagesRepo(selectedRepo) || !user || !authToken) return;
    const activePlans = plans.filter((p) => p.action !== 'skip');
    if (activePlans.length === 0) return;

    const abortCtrl = new AbortController();
    syncAbortRef.current = abortCtrl;
    let leaseLost = false;
    let lockBundle: ActiveRepoLockBundle | null = null;
    setIsSyncingFolder(true);
    setSyncError(null);
    setSyncModalError(null);
    setSyncBatchSummary(null);

    const beforeStatesByIdx: Record<number, LivePackageState | undefined> = {
      ...syncLiveStatesByIndex,
    };
    const activePkgNames = Array.from(new Set(activePlans.map((p) => p.ociName)));

    const initialStatuses: Record<number, SyncItemStatus> = {};
    for (const p of plans) {
      if (p.action === 'skip') {
        initialStatuses[p.idx] = { state: 'skipped', message: 'Skipped' };
      }
    }
    setSyncStatuses(initialStatuses);

    let syncedCount = 0;
    let totalReplacedCount = 0;
    let wasCancelled = false;
    const skippedCount = plans.length - activePlans.length;
    const batchErrors: string[] = [];
    const indexAddOrUpdate: Array<{
      pkgName: string;
      manifestDigest: string;
      details: OciPackageDetails;
    }> = [];
    const indexRemoveKeys: string[] = [];

    try {
      setSyncOverallProgress({
        current: 0,
        total: activePlans.length,
        message: 'Acquiring upload lock(s) for selected packages...',
        percent: 0,
      });

      const pkgLockRepo = resolveCanonicalOwnerLockRepo(
        repos,
        selectedRepo,
        selectedRepo.owner.login
      );
      lockBundle = await acquireRepoPackageLocks({
        repo: pkgLockRepo,
        githubToken: authToken,
        ownerLogin: user.login,
        packageNames: activePkgNames,
        operation: 'sync',
        signal: abortCtrl.signal,
        onWaiting: (info) =>
          setSyncOverallProgress({
            current: 0,
            total: activePlans.length,
            message: formatLockWaitLabel(info),
            percent: 0,
          }),
        onLeaseLost: () => {
          leaseLost = true;
          abortCtrl.abort();
        },
      });

      if (abortCtrl.signal.aborted) {
        throw new DOMException('Sync cancelled', 'AbortError');
      }

      setSyncOverallProgress({
        current: 0,
        total: activePlans.length,
        message: 'Checking GitHub & repository index for latest updates...',
        percent: 2,
      });

      const remoteIndexPromise = syncRemoteRepoIndexIfChanged(selectedRepo);
      const freshByPkgName: Record<string, LivePackageState> = {};
      await mapWithConcurrency(activePkgNames, 4, async (pkgName) => {
        if (abortCtrl.signal.aborted) return;
        freshByPkgName[pkgName] = await fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: selectedRepo.owner.login,
          ownerType: selectedRepo.owner.type,
          packageName: pkgName,
        });
      });

      const latestIndexMap = await remoteIndexPromise;
      if (abortCtrl.signal.aborted) {
        throw new DOMException('Sync cancelled', 'AbortError');
      }

      const refreshedByIdx: Record<number, LivePackageState> = {};
      for (const entry of syncReviewSelectedItems) {
        if (freshByPkgName[entry.ociName]) {
          refreshedByIdx[entry.idx] = freshByPkgName[entry.ociName];
        }
      }

      const changedPkgNames: string[] = [];
      for (const pkgName of activePkgNames) {
        const freshState = freshByPkgName[pkgName];
        if (!freshState) continue;
        if (freshState.exists && freshState.versions.length > 0) {
          void indexVersionList(
            pkgName,
            freshState.packageItem?.owner.login || selectedRepo.owner.login,
            freshState.versions,
            latestIndexMap
          );
        }
        const samplePlan = activePlans.find((p) => p.ociName === pkgName);
        const beforeVersions = samplePlan
          ? beforeStatesByIdx[samplePlan.idx]?.versions || []
          : [];
        if (
          getVersionStateSignature(freshState.versions) !==
          getVersionStateSignature(beforeVersions)
        ) {
          changedPkgNames.push(pkgName);
        }
      }

      if (changedPkgNames.length > 0) {
        setSyncLiveStatesByIndex((prev) => ({ ...prev, ...refreshedByIdx }));
        await lockBundle.releaseAll();
        lockBundle = null;
        setSyncModalError(
          `Another PC updated ${changedPkgNames
            .map((n) => `"${n}"`)
            .join(', ')} while you were waiting. The version list above has been refreshed - please review New vs Replace and tags, then click Sync again.`
        );
        return;
      }

      // Refresh unedited auto-timestamp tags to current time right before starting batch
      const batchNowTag = formatTimestampTag(
        new Date(),
        settings.clockFormat,
        settings.dateFormat
      );
      const resolvedPlans = activePlans.map((plan) => ({
        ...plan,
        tag: plan.isTagAutoTimestamp ? batchNowTag : plan.tag,
        packageOwnerLogin:
          freshByPkgName[plan.ociName]?.packageItem?.owner.login ||
          plan.packageOwnerLogin,
        packageOwnerType:
          freshByPkgName[plan.ociName]?.packageItem?.owner.type ||
          plan.packageOwnerType,
      }));

      const batchTagCollisions: string[] = [];
      for (const plan of resolvedPlans) {
        const replaceIdSet = new Set(plan.replaceVersions.map((v) => v.id));
        const liveVersions = freshByPkgName[plan.ociName]?.versions || [];
        const collides = liveVersions.some(
          (v) =>
            !replaceIdSet.has(v.id) &&
            (v.metadata?.container?.tags || []).includes(plan.tag)
        );
        if (collides) {
          batchTagCollisions.push(`${plan.ociName}:${plan.tag}`);
        }
      }
      if (batchTagCollisions.length > 0) {
        await lockBundle.releaseAll();
        lockBundle = null;
        setSyncModalError(
          `Tag collision detected for ${batchTagCollisions.join(
            ', '
          )}. Please enter a new tag or tick the existing version to replace it, then click Sync again.`
        );
        return;
      }

      for (let i = 0; i < resolvedPlans.length; i++) {
        if (abortCtrl.signal.aborted) {
          wasCancelled = true;
          break;
        }
        const plan = resolvedPlans[i];
        const basePercent = Math.floor((i / resolvedPlans.length) * 100);

        setSyncOverallProgress({
          current: i + 1,
          total: resolvedPlans.length,
          message: `Reading files for ${plan.ociName}:${plan.tag}...`,
          percent: basePercent,
        });

        setSyncStatuses((prev) => ({
          ...prev,
          [plan.idx]: {
            state: 'uploading',
            message: 'Reading files...',
            percent: 5,
          },
        }));

        try {
          const isBareEmptyRootSubfolder =
            plan.item.kind === 'root-subfolder' && plan.item.files.length === 0;
          const canStreamDesktop =
            Boolean(window.electronAPI?.buildOciLayerFile) &&
            Boolean(window.electronAPI?.uploadBlobFromFile) &&
            (isBareEmptyRootSubfolder
              ? Boolean(plan.item.fullPath)
              : plan.item.files.length > 0 &&
                plan.item.files.every(
                  (f) => Boolean(f.fullPath) || Boolean(f.isDirectory)
                ));

          let tarFiles: TarInputFile[] | undefined;
          let desktopFiles: DesktopStreamingInputFile[] | undefined;

          if (canStreamDesktop) {
            desktopFiles = isBareEmptyRootSubfolder
              ? [
                  {
                    fullPath: plan.item.fullPath || '',
                    relativePath: '.',
                    size: 0,
                    mtime: plan.item.mtime,
                    isDirectory: true,
                  },
                ]
              : plan.item.files.map((f) => ({
                  fullPath: f.fullPath || '',
                  relativePath: f.relativePath,
                  size: f.isDirectory ? 0 : f.size,
                  mtime: f.mtime,
                  ...(f.isDirectory ? { isDirectory: true } : {}),
                }));
          } else {
            try {
              tarFiles = await readRootSyncItemFiles(plan.item);
            } catch (err) {
              throw normalizeMemoryLimitError(err, 'upload');
            }
          }

          const details = await buildAndPushOciImage({
            username: user.login,
            githubToken: authToken,
            repo: selectedRepo,
            rawImageName: plan.item.name,
            tag: plan.tag,
            mode: plan.item.kind,
            files: tarFiles,
            desktopFiles,
            uploadTransferMode: settings.uploadTransferMode,
            beforePublishManifest: () => lockBundle!.verifyAllHeld(),
            signal: abortCtrl.signal,
            onProgress: (p) => {
              const overallPct = Math.min(
                99,
                Math.floor(((i + p.percent / 100) / resolvedPlans.length) * 100)
              );
              setSyncOverallProgress({
                current: i + 1,
                total: resolvedPlans.length,
                message: `${plan.ociName}:${plan.tag} - ${p.message}`,
                percent: overallPct,
              });
              setSyncStatuses((prev) => ({
                ...prev,
                [plan.idx]: {
                  state: 'uploading',
                  message: p.message,
                  percent: p.percent,
                },
              }));
            },
          });

          const syncedPkgKey = details.packageName.toLowerCase();
          setDeletedPkgTombstones((prev) => {
            if (!prev[syncedPkgKey]) return prev;
            const next = { ...prev };
            delete next[syncedPkgKey];
            return next;
          });

          if (details.manifestDigest) {
            const vKey = makeVersionStateKey(details.packageName, details.manifestDigest);
            setInspectedByKey((prev) => ({
              ...prev,
              [vKey]: details,
            }));
            indexAddOrUpdate.push({
              pkgName: details.packageName,
              manifestDigest: details.manifestDigest,
              details,
            });
          }

          let deleteErrors: string[] = [];
          if (plan.replaceVersions.length > 0) {
            await lockBundle.verifyAllHeld();
            setSyncOverallProgress({
              current: i + 1,
              total: resolvedPlans.length,
              message: `Removing ${plan.replaceVersions.length} old version(s) of ${plan.ociName}...`,
              percent: Math.min(
                99,
                Math.floor(((i + 0.96) / resolvedPlans.length) * 100)
              ),
            });
            deleteErrors = await deleteReplacedVersions({
              githubToken: authToken,
              currentUserLogin: user.login,
              owner: plan.packageOwnerLogin,
              ownerType: plan.packageOwnerType,
              packageName: details.packageName,
              newManifestDigest: details.manifestDigest,
              targets: plan.replaceVersions,
              onDeleted: (ver) =>
                indexRemoveKeys.push(
                  makeVersionStateKey(details.packageName, ver.name)
                ),
            });
            totalReplacedCount +=
              plan.replaceVersions.length - deleteErrors.length;
          }

          syncedCount += 1;

          if (deleteErrors.length > 0) {
            const msg = `Uploaded ${details.packageName}:${details.tag}, but failed to remove old version(s): ${deleteErrors.join('; ')}`;
            batchErrors.push(msg);
            setSyncStatuses((prev) => ({
              ...prev,
              [plan.idx]: { state: 'error', message: msg },
            }));
          } else {
            setSyncStatuses((prev) => ({
              ...prev,
              [plan.idx]: {
                state: 'done',
                message: `Uploaded ${details.packageName}:${details.tag}`,
                percent: 100,
              },
            }));
          }
        } catch (err: unknown) {
          if (isAbortError(err)) {
            wasCancelled = true;
            setSyncStatuses((prev) => ({
              ...prev,
              [plan.idx]: { state: 'error', message: 'Cancelled' },
            }));
            break;
          }
          const msg = err instanceof Error ? err.message : String(err);
          batchErrors.push(`${plan.ociName}: ${msg}`);
          setSyncStatuses((prev) => ({
            ...prev,
            [plan.idx]: { state: 'error', message: msg },
          }));
        }
      }

      if (indexAddOrUpdate.length > 0 || indexRemoveKeys.length > 0) {
        setSyncOverallProgress({
          current: resolvedPlans.length,
          total: resolvedPlans.length,
          message: 'Updating repository file index...',
          percent: 99,
        });
        await enqueueRepoIndexMutation({
          repo: selectedRepo,
          addOrUpdate: indexAddOrUpdate,
          removeKeys: indexRemoveKeys,
        });
      }

      await lockBundle?.releaseAll();
      lockBundle = null;
      if (syncAbortRef.current === abortCtrl) {
        syncAbortRef.current = null;
      }
      setSyncOverallProgress(null);
      setIsSyncingFolder(false);

      if (leaseLost) {
        setSyncModalError(
          syncedCount > 0
            ? `Sync stopped because this device lost its upload lock after being inactive or disconnected (${syncedCount} earlier item(s) uploaded and indexed).`
            : 'Sync aborted because this device lost its upload lock after being inactive or disconnected. Please try again.'
        );
      } else if (wasCancelled) {
        setSyncModalError(
          syncedCount > 0
            ? `Sync cancelled (${syncedCount} completed item(s) uploaded and indexed).`
            : 'Sync cancelled.'
        );
      } else if (batchErrors.length > 0) {
        setSyncModalError(batchErrors.join(' | '));
      } else {
        setShowSyncReviewModal(false);
        setSyncBatchSummary({
          syncedCount,
          skippedCount,
          replacedCount: totalReplacedCount,
        });
      }

      void refreshPackages();
    } catch (err: unknown) {
      if (leaseLost) {
        setSyncModalError(
          'Sync aborted because this device lost its upload lock after being inactive or disconnected. Please try again.'
        );
      } else if (isAbortError(err)) {
        setSyncModalError('Sync cancelled.');
      } else {
        setSyncModalError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      await lockBundle?.releaseAll();
      if (syncAbortRef.current === abortCtrl) {
        syncAbortRef.current = null;
      }
      setSyncOverallProgress(null);
      setIsSyncingFolder(false);
    }
  }

  // --- TAB 3 & MODAL: Version Inspect, Download, and Delete handlers ---
  function handleToggleVersionExpand(versionKey: string) {
    const next = new Set(expandedVersionKeys);
    if (next.has(versionKey)) {
      next.delete(versionKey);
    } else {
      next.add(versionKey);
    }
    setExpandedVersionKeys(next);
  }

  function handleCancelInspect() {
    if (inspectAbortRef.current) {
      inspectAbortRef.current.abort();
      inspectAbortRef.current = null;
    }
    setInspectingKey(null);
    setInspectProgress(0);
  }

  async function handleLoadVersionFiles(
    pkgName: string,
    ownerLogin: string,
    version: GitHubPackageVersion
  ) {
    if (!selectedRepo || !user || !authToken) return;
    if (inspectAbortRef.current) {
      inspectAbortRef.current.abort();
    }
    const vKey = makeVersionStateKey(pkgName, version.name);
    const info = getVersionReferenceInfo(version);
    const ac = new AbortController();
    inspectAbortRef.current = ac;
    setInspectingKey(vKey);
    setInspectProgress(0);
    setVersionNotices((prev) => {
      if (!prev[vKey]) return prev;
      const next = { ...prev };
      delete next[vKey];
      return next;
    });

    try {
      if (
        !isRepoIndexPackageName(pkgName) &&
        !isUnlinkedPackagesRepo(selectedRepo)
      ) {
        const latestIndexMap = await syncRemoteRepoIndexIfChanged(selectedRepo);
        if (ac.signal.aborted) return;
        const remoteRecord = latestIndexMap[vKey];
        if (remoteRecord) {
          const restored = indexRecordToOciDetails(
            remoteRecord,
            info.primaryTag || info.shortDigest
          );
          setInspectedByKey((prev) => ({
            ...prev,
            [vKey]: restored,
          }));
          setExpandedVersionKeys((prev) => new Set(prev).add(vKey));
          return;
        }
      }

      const details = await inspectPackageManifest({
        username: user.login,
        githubToken: authToken,
        owner:
          ownerLogin ||
          (isUnlinkedPackagesRepo(selectedRepo)
            ? user.login
            : selectedRepo.owner.login),
        packageName: pkgName,
        tag: info.primaryTag || info.shortDigest,
        reference: info.inspectRef,
        forceLoadLayer: true,
        onProgress: (pct) => setInspectProgress(pct),
        signal: ac.signal,
      });
      setInspectedByKey((prev) => ({
        ...prev,
        [vKey]: details,
      }));
      setExpandedVersionKeys((prev) => new Set(prev).add(vKey));

      if (
        !isRepoIndexPackageName(pkgName) &&
        !isUnlinkedPackagesRepo(selectedRepo)
      ) {
        void enqueueRepoIndexMutation({
          repo: selectedRepo,
          addOrUpdate: [
            {
              pkgName,
              manifestDigest: details.manifestDigest || version.name,
              details,
            },
          ],
        });
      }
    } catch (err: unknown) {
      if (isAbortError(err)) {
        return;
      }
      setVersionNotices((prev) => ({
        ...prev,
        [vKey]: {
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      if (inspectAbortRef.current === ac) {
        inspectAbortRef.current = null;
      }
      setInspectingKey(null);
      setInspectProgress(0);
    }
  }

  function triggerBrowserDownload(bytes: Uint8Array, fileName: string) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function handleCancelDownload() {
    downloadAbortRef.current?.abort();
  }

  async function runDesktopDownloadAndExtract(opts: {
    pkg: GitHubPackageItem;
    version: GitHubPackageVersion;
    vKey: string;
    displayLabel: string;
    details: OciPackageDetails;
    parentDir: string;
    folderName: string;
    replaceExisting: boolean;
  }) {
    if (!selectedRepo || !user || !authToken) return;
    const {
      pkg,
      version,
      vKey,
      displayLabel,
      details,
      parentDir,
      folderName,
      replaceExisting,
    } = opts;
    const info = getVersionReferenceInfo(version);
    const abortCtrl = new AbortController();
    downloadAbortRef.current = abortCtrl;
    setDownloadingKey(vKey);
    setDownloadProgress({ message: 'Preparing download...', percent: 1 });
    setVersionNotices((prev) => {
      const next = { ...prev };
      delete next[vKey];
      return next;
    });

    const wasUnindexed = Boolean(
      details.needsManualLoad || details.files.length === 0
    );

    try {
      const res = await downloadAndExtractPackageToDiskDesktop({
        username: user.login,
        githubToken: authToken,
        owner: pkg.owner.login,
        packageName: pkg.name,
        tag: info.primaryTag || info.shortDigest,
        reference: info.inspectRef,
        preloadedDetails: details,
        parentDir,
        folderName,
        replaceExisting,
        signal: abortCtrl.signal,
        onProgress: (p) => setDownloadProgress(p),
      });

      setInspectedByKey((prev) => ({
        ...prev,
        [vKey]: res.details,
      }));

      if (
        res.saved &&
        wasUnindexed &&
        !isRepoIndexPackageName(pkg.name) &&
        !isUnlinkedPackagesRepo(selectedRepo)
      ) {
        void enqueueRepoIndexMutation({
          repo: selectedRepo,
          addOrUpdate: [
            {
              pkgName: pkg.name,
              manifestDigest: res.details.manifestDigest || version.name,
              details: res.details,
            },
          ],
        });
      }

      if (res.saved) {
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'success',
            text: formatExtractionNoticeText(
              res.fileCount,
              res.emptyFolderCount,
              displayLabel,
              res.outputPath
            ),
          },
        }));
      }
    } catch (err: unknown) {
      if (abortCtrl.signal.aborted) {
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'warning',
            text: 'Download cancelled.',
          },
        }));
      } else {
        const friendly = normalizeMemoryLimitError(err, 'download');
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'error',
            text: friendly.message,
          },
        }));
      }
    } finally {
      if (downloadAbortRef.current === abortCtrl) {
        downloadAbortRef.current = null;
      }
      setDownloadingKey(null);
      setDownloadProgress(null);
    }
  }

  async function handleDownloadVersion(
    pkg: GitHubPackageItem,
    version: GitHubPackageVersion
  ) {
    if (!selectedRepo || !user || !authToken) return;
    const vKey = makeVersionStateKey(pkg.name, version.name);
    const info = getVersionReferenceInfo(version);
    const displayLabel = `${pkg.name}${info.pullSuffix}`;

    setVersionNotices((prev) => {
      const next = { ...prev };
      delete next[vKey];
      return next;
    });

    if (
      window.electronAPI?.prepareExtractDestination &&
      window.electronAPI?.downloadAndExtractLayer
    ) {
      setDownloadingKey(vKey);
      setDownloadProgress({ message: 'Fetching package metadata...', percent: 1 });
      try {
        const details =
          inspectedByKey[vKey] ||
          (await inspectPackageManifest({
            username: user.login,
            githubToken: authToken,
            owner: pkg.owner.login,
            packageName: pkg.name,
            tag: info.primaryTag || info.shortDigest,
            reference: info.inspectRef,
            skipLayerScan: true,
          }));

        if (!details.layerDigest) {
          throw new Error('Package manifest does not contain a downloadable layer.');
        }

        const prep = await window.electronAPI.prepareExtractDestination({
          defaultFolderName: details.originalName || pkg.name,
        });

        if (prep.canceled || !prep.parentDir || !prep.folderName) {
          setDownloadingKey(null);
          setDownloadProgress(null);
          return;
        }

        if (prep.exists && prep.suggestedName) {
          setDownloadingKey(null);
          setDownloadProgress(null);
          setExtractConflict({
            pkg,
            version,
            vKey,
            displayLabel,
            details,
            parentDir: prep.parentDir,
            folderName: prep.folderName,
            suggestedName: prep.suggestedName,
          });
          return;
        }

        await runDesktopDownloadAndExtract({
          pkg,
          version,
          vKey,
          displayLabel,
          details,
          parentDir: prep.parentDir,
          folderName: prep.folderName,
          replaceExisting: false,
        });
      } catch (err: unknown) {
        setDownloadingKey(null);
        setDownloadProgress(null);
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'error',
            text: err instanceof Error ? err.message : String(err),
          },
        }));
      }
      return;
    }

    const abortCtrl = new AbortController();
    downloadAbortRef.current = abortCtrl;
    setDownloadingKey(vKey);
    setDownloadProgress(null);

    try {
      const prevDetails = inspectedByKeyRef.current[vKey];
      const wasUnindexed = Boolean(
        !prevDetails || prevDetails.needsManualLoad || prevDetails.files.length === 0
      );
      const { details, extractedFiles } = await downloadAndExtractPackage({
        username: user.login,
        githubToken: authToken,
        owner: pkg.owner.login,
        packageName: pkg.name,
        tag: info.primaryTag || info.shortDigest,
        reference: info.inspectRef,
        signal: abortCtrl.signal,
      });

      setInspectedByKey((prev) => ({
        ...prev,
        [vKey]: details,
      }));

      if (
        wasUnindexed &&
        !isRepoIndexPackageName(pkg.name) &&
        !isUnlinkedPackagesRepo(selectedRepo)
      ) {
        void enqueueRepoIndexMutation({
          repo: selectedRepo,
          addOrUpdate: [
            {
              pkgName: pkg.name,
              manifestDigest: details.manifestDigest || version.name,
              details,
            },
          ],
        });
      }

      if (extractedFiles.length === 0) {
        throw new Error('No files or folders were found inside the image layer.');
      }

      const extractedSummary = summarizeArchiveEntries(
        extractedFiles.map((f) => ({
          path: f.relativePath,
          isDirectory: f.isDirectory,
        }))
      );

      if (window.electronAPI?.saveExtractedFiles) {
        const res = await window.electronAPI.saveExtractedFiles(
          details.originalName || pkg.name,
          extractedFiles
        );
        if (res.saved) {
          setVersionNotices((prev) => ({
            ...prev,
            [vKey]: {
              type: 'success',
              text: formatExtractionNoticeText(
                extractedSummary.regularFileCount,
                extractedSummary.emptyFolderCount,
                displayLabel,
                res.outputPath
              ),
            },
          }));
        }
        return;
      }

      if (extractedFiles.length === 1 && !extractedFiles[0].isDirectory) {
        const single = extractedFiles[0];
        const fileName = single.relativePath.split('/').pop() || pkg.name;
        triggerBrowserDownload(single.data, fileName);
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'success',
            text: `Downloaded "${fileName}" (${formatBytes(single.data.byteLength)})`,
          },
        }));
      } else {
        const zipBytes = createZipFromExtractedFiles(extractedFiles);
        const zipName = `${details.originalName || pkg.name}.zip`;
        triggerBrowserDownload(zipBytes, zipName);
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'success',
            text: `Downloaded ${extractedSummary.regularFileCount} file(s)${
              extractedSummary.emptyFolderCount > 0
                ? ` and ${extractedSummary.emptyFolderCount} empty folder(s)`
                : ''
            } from "${displayLabel}" as "${zipName}" (${formatBytes(
              zipBytes.byteLength
            )})`,
          },
        }));
      }
    } catch (err: unknown) {
      if (abortCtrl.signal.aborted) {
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'warning',
            text: 'Download cancelled.',
          },
        }));
      } else {
        const friendly = normalizeMemoryLimitError(err, 'download');
        setVersionNotices((prev) => ({
          ...prev,
          [vKey]: {
            type: 'error',
            text: friendly.message,
          },
        }));
      }
    } finally {
      if (downloadAbortRef.current === abortCtrl) {
        downloadAbortRef.current = null;
      }
      setDownloadingKey(null);
      setDownloadProgress(null);
    }
  }

  function recordDeletedPkgTombstone(pkg: GitHubPackageItem, message: string) {
    const pkgKey = pkg.name.toLowerCase();
    const repoIdx = repoPackages.findIndex((p) => p.name.toLowerCase() === pkgKey);
    const index = Math.max(0, repoIdx);

    setDeletedPkgTombstones((prev) => ({
      ...prev,
      [pkgKey]: { pkg, index, message },
    }));
    setPkgNotices((prev) => {
      if (!prev[pkgKey]) return prev;
      const next = { ...prev };
      delete next[pkgKey];
      return next;
    });
  }

  function dismissDeletedTombstone(pkgName: string) {
    const pkgKey = pkgName.toLowerCase();
    setDeletedPkgTombstones((prev) => {
      const next = { ...prev };
      delete next[pkgKey];
      return next;
    });
    setRepoPackages((prev) => prev.filter((p) => p.name.toLowerCase() !== pkgKey));
  }

  function dismissPkgNotice(pkgKey: string) {
    setPkgNotices((prev) => {
      if (!prev[pkgKey]) return prev;
      const next = { ...prev };
      delete next[pkgKey];
      return next;
    });
  }

  function dismissVersionNotice(vKey: string) {
    setVersionNotices((prev) => {
      if (!prev[vKey]) return prev;
      const next = { ...prev };
      delete next[vKey];
      return next;
    });
  }

  function renderInlineNotice(
    notice: InlineNotice | undefined,
    onDismiss: () => void
  ) {
    if (!notice) return null;
    const bannerClass =
      notice.type === 'success'
        ? 'theme-success-banner'
        : notice.type === 'warning'
        ? 'theme-warning-banner'
        : 'theme-error-banner';
    const Icon = notice.type === 'success' ? CheckCircle2 : AlertCircle;

    return (
      <div
        className={`p-3 rounded-md text-xs flex items-center justify-between gap-2 ${bannerClass}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Icon className="w-4 h-4 shrink-0" />
          <span className="break-words">{notice.text}</span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="modal-close-btn p-1 shrink-0 cursor-pointer"
          title="Dismiss notice"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  async function handleDeleteVersionConfirmed(target: {
    pkg: GitHubPackageItem;
    version: GitHubPackageVersion;
  }) {
    if (!selectedRepo || !user || !authToken) return;
    const { pkg, version } = target;
    const pkgKey = pkg.name.toLowerCase();
    const vKey = makeVersionStateKey(pkg.name, version.name);
    const info = getVersionReferenceInfo(version);
    const siblingVersions = packageVersionsMap[pkgKey] || [];

    setDeletingVersionKey(vKey);
    setConfirmDeleteVersion(null);
    setConfirmDeletePkg(null);
    setVersionNotices((prev) => {
      const next = { ...prev };
      delete next[vKey];
      return next;
    });

    const lockRepo = resolveCanonicalOwnerLockRepo(repos, selectedRepo, pkg.owner.login);
    const shouldLockPkg = !isRepoIndexPackageName(pkg.name) && !isUnlinkedPackagesRepo(lockRepo);
    const shouldUpdateSelectedIndex =
      !isRepoIndexPackageName(pkg.name) &&
      !isUnlinkedPackagesRepo(selectedRepo);
    let pkgLock: ActiveRepoLock | null = null;

    try {
      if (shouldLockPkg) {
        pkgLock = await acquireRepoLock({
          repo: lockRepo,
          githubToken: authToken,
          ownerLogin: user.login,
          lockKey: getPackageLockKey(pkg.name),
          packageName: pkg.name,
          operation: 'delete',
          onWaiting: (info) =>
            setVersionNotices((prev) => ({
              ...prev,
              [vKey]: {
                type: 'warning',
                text: formatLockWaitLabel(info, pkg.name),
              },
            })),
        });
      }

      // Check live version list after acquiring lock so we don't delete the whole
      // package if another PC uploaded another version while we waited.
      let effectiveVersions = siblingVersions;
      if (shouldLockPkg) {
        if (pkgLock?.hadToWait) {
          setVersionNotices((prev) => {
            if (!prev[vKey]) return prev;
            const next = { ...prev };
            delete next[vKey];
            return next;
          });
        }

        const liveState = await fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: pkg.owner.login,
          ownerType: pkg.owner.type,
          packageName: pkg.name,
        });
        effectiveVersions = liveState.versions;

        if (!liveState.exists || !effectiveVersions.some((v) => v.id === version.id)) {
          setVersionNotices((prev) => {
            const next = { ...prev };
            delete next[vKey];
            return next;
          });
          if (shouldUpdateSelectedIndex) {
            await enqueueRepoIndexMutation({
              repo: selectedRepo,
              ...(liveState.exists ? { removeKeys: [vKey] } : { removePkgNames: [pkg.name] }),
            });
          }
          await refreshPackages();
          return;
        }
      }

      if (effectiveVersions.length <= 1) {
        await deleteGitHubPackage({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: pkg.owner.login,
          ownerType: pkg.owner.type,
          packageName: pkg.name,
        });
        recordDeletedPkgTombstone(
          pkg,
          `Removed "${pkg.name}" (last remaining version deleted) from GitHub Packages.`
        );
        if (shouldUpdateSelectedIndex) {
          await enqueueRepoIndexMutation({
            repo: selectedRepo,
            removePkgNames: [pkg.name],
          });
        }
      } else {
        await deletePackageVersion({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: pkg.owner.login,
          ownerType: pkg.owner.type,
          packageName: pkg.name,
          versionId: version.id,
        });
        setPkgNotices((prev) => ({
          ...prev,
          [pkgKey]: {
            type: 'success',
            text: `Removed version "${pkg.name}${info.pullSuffix}" from GitHub Packages.`,
          },
        }));
        if (shouldUpdateSelectedIndex) {
          await enqueueRepoIndexMutation({
            repo: selectedRepo,
            removeKeys: [vKey],
          });
        }
      }
      await refreshPackages();
    } catch (err: unknown) {
      setVersionNotices((prev) => ({
        ...prev,
        [vKey]: {
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      await pkgLock?.release();
      setDeletingVersionKey(null);
    }
  }

  async function handleDeletePackageConfirmed(pkg: GitHubPackageItem) {
    if (!selectedRepo || !user || !authToken) return;
    const pkgKey = pkg.name.toLowerCase();
    const lockRepo = resolveCanonicalOwnerLockRepo(repos, selectedRepo, pkg.owner.login);
    const shouldLockPkg = !isRepoIndexPackageName(pkg.name) && !isUnlinkedPackagesRepo(lockRepo);
    const shouldUpdateSelectedIndex =
      !isRepoIndexPackageName(pkg.name) &&
      !isUnlinkedPackagesRepo(selectedRepo);
    const beforeVersions = packageVersionsMap[pkgKey] || [];
    setDeletingPkgName(pkg.name);
    setConfirmDeletePkg(null);
    let pkgLock: ActiveRepoLock | null = null;
    try {
      if (shouldLockPkg) {
        pkgLock = await acquireRepoLock({
          repo: lockRepo,
          githubToken: authToken,
          ownerLogin: user.login,
          lockKey: getPackageLockKey(pkg.name),
          packageName: pkg.name,
          operation: 'delete',
          onWaiting: (info) =>
            setPkgNotices((prev) => ({
              ...prev,
              [pkgKey]: {
                type: 'warning',
                text: formatLockWaitLabel(info, pkg.name),
              },
            })),
        });

        if (pkgLock.hadToWait) {
          setPkgNotices((prev) => {
            if (!prev[pkgKey]) return prev;
            const next = { ...prev };
            delete next[pkgKey];
            return next;
          });
        }

        const liveState = await fetchLivePackageState({
          githubToken: authToken,
          currentUserLogin: user.login,
          owner: pkg.owner.login,
          ownerType: pkg.owner.type,
          packageName: pkg.name,
        });
        if (!liveState.exists) {
          recordDeletedPkgTombstone(
            pkg,
            `Removed package "${pkg.name}" from GitHub Packages.`
          );
          if (shouldUpdateSelectedIndex) {
            await enqueueRepoIndexMutation({
              repo: selectedRepo,
              removePkgNames: [pkg.name],
            });
          }
          await refreshPackages();
          return;
        }
        if (
          pkgLock.hadToWait &&
          getVersionStateSignature(liveState.versions) !==
            getVersionStateSignature(beforeVersions)
        ) {
          setPkgNotices((prev) => ({
            ...prev,
            [pkgKey]: {
              type: 'warning',
              text: `Another PC updated "${pkg.name}" while you were waiting. The version list has been refreshed - click Remove Package again if you still want to delete all versions.`,
            },
          }));
          await refreshPackages();
          return;
        }
      }

      await deleteGitHubPackage({
        githubToken: authToken,
        currentUserLogin: user.login,
        owner: pkg.owner.login,
        ownerType: pkg.owner.type,
        packageName: pkg.name,
      });
      recordDeletedPkgTombstone(
        pkg,
        `Removed package "${pkg.name}" from GitHub Packages.`
      );
      if (shouldUpdateSelectedIndex) {
        await enqueueRepoIndexMutation({
          repo: selectedRepo,
          removePkgNames: [pkg.name],
        });
      }
      await refreshPackages();
    } catch (err: unknown) {
      setPkgNotices((prev) => ({
        ...prev,
        [pkgKey]: {
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      await pkgLock?.release();
      setDeletingPkgName(null);
    }
  }

  function copyToClipboard(text: string) {
    navigator.clipboard.writeText(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(null), 2000);
  }

  const tokenGenUrl =
    'https://github.com/settings/tokens/new?description=GHCR%20Manager&scopes=repo,write:packages,read:packages,delete:packages';

  return (
    <div className="min-h-screen font-sans flex flex-col items-center py-10 px-4 transition-colors duration-200">
      <Header
        isDarkMode={isDarkMode}
        settings={settings}
        user={user}
        selectedRepo={selectedRepo}
        reposLoading={reposLoading}
        authLoading={authLoading}
        showMenu={showMenu}
        setShowMenu={setShowMenu}
        onOpenSettings={() => setShowSettingsModal(true)}
        onOpenHelp={() => setShowHelpModal(true)}
        onOpenAbout={() => setShowAboutModal(true)}
        onCheckForUpdates={handleCheckForUpdates}
        onSignOut={handleSignOut}
      />

      {!user ? (
        /* ==================== SIGN-IN VIEW ==================== */
        <main className="w-full max-w-xl relative z-10 mt-2">
          <div className="bg-[#161b22] border border-[#30363d] rounded-xl shadow-2xl p-6 sm:p-8 space-y-6">
            {/* Auth Method Tabs */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-[#0d1117] rounded-lg border border-[#30363d]">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('pat');
                  setAuthError(null);
                }}
                className={`py-2 px-3 rounded-md text-xs font-semibold transition flex items-center justify-center gap-2 cursor-pointer ${
                  authTab === 'pat'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                GitHub Token (Instant)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('device');
                  setAuthError(null);
                }}
                className={`py-2 px-3 rounded-md text-xs font-semibold transition flex items-center justify-center gap-2 cursor-pointer ${
                  authTab === 'device'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-gray-400 hover:text-gray-200'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                OAuth Device Flow
              </button>
            </div>

            {authError && (
              <div className="p-3.5 rounded-md theme-error-banner text-xs flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            {authTab === 'pat' ? (
              <div className="space-y-5">
                <div className="p-3.5 rounded-md bg-[#0d1117] border border-[#30363d] text-xs text-gray-300 space-y-2.5">
                  <div className="font-semibold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 header-logo" />
                    Required GitHub Permissions (Read &amp; Write):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {['repo', 'write:packages', 'read:packages', 'delete:packages'].map(
                      (scope) => (
                        <span
                          key={scope}
                          className="px-2 py-0.5 rounded bg-[#161b22] border border-[#30363d] text-gray-200 font-mono text-[11px]"
                        >
                          {scope}
                        </span>
                      )
                    )}
                  </div>
                  <a
                    href={tokenGenUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-gray-300 hover:text-white font-semibold pt-0.5 underline"
                  >
                    Open GitHub with scopes pre-selected
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                    Personal Access Token (Classic `ghp_...`)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="password"
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          handleSignInWithToken(tokenInput, { source: 'pat' });
                        }
                      }}
                      placeholder="ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                      className="flex-1 px-3.5 py-2.5 rounded-md bg-[#0d1117] border border-[#30363d] text-sm text-white focus:outline-none font-mono"
                    />
                    <button
                      type="button"
                      disabled={authLoading || !tokenInput.trim()}
                      onClick={() =>
                        handleSignInWithToken(tokenInput, { source: 'pat' })
                      }
                      className="py-2.5 px-5 rounded-md bg-blue-600 font-semibold text-xs transition flex items-center justify-center gap-2 cursor-pointer shrink-0"
                    >
                      {authLoading ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Github className="w-4 h-4" />
                      )}
                      Sign In
                    </button>
                  </div>
                </div>

                {/* Saved Personal Access Tokens List (Outside, directly below PAT textbox) */}
                <div className="pt-2 border-t border-[#30363d]">
                  <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block mb-2">
                    Saved Personal Access Tokens:
                  </span>
                  {savedPats.length === 0 ? (
                    <p className="text-xs text-gray-500 italic p-3 border border-dashed border-[#30363d] rounded-md text-center">
                      No saved tokens yet. Sign in above and your token will be saved here as &lt;username&gt;/ghp_••••xxxx.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {savedPats.map((entry, idx) => {
                        const isEditing = editingPatIndex === idx;
                        const displayTag = entry.customName
                          ? `${entry.username}/${entry.customName}`
                          : `${entry.username}/${entry.maskedSuffix}`;

                        return (
                          <div
                            key={`${entry.username}-${entry.maskedSuffix}-${idx}`}
                            onClick={() =>
                              !isEditing &&
                              handleSignInWithToken(entry.token, { source: 'pat' })
                            }
                            className="flex items-center justify-between p-2.5 rounded-md border border-[#30363d] bg-[#0d1117] hover:border-gray-500 cursor-pointer text-xs transition-all"
                          >
                            {isEditing ? (
                              <div
                                className="flex items-center gap-1.5 flex-1 min-w-0 mr-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className="text-xs font-mono text-gray-400 shrink-0">
                                  {entry.username}/
                                </span>
                                <input
                                  type="text"
                                  value={editingPatNameInput}
                                  onChange={(e) =>
                                    setEditingPatNameInput(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      handleRenamePat(entry.token, editingPatNameInput);
                                    }
                                    if (e.key === 'Escape') {
                                      setEditingPatIndex(null);
                                    }
                                  }}
                                  placeholder={entry.maskedSuffix}
                                  autoFocus
                                  className="flex-1 bg-[#161b22] border border-[#30363d] rounded px-2 py-1 text-xs text-gray-200 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRenamePat(entry.token, editingPatNameInput)
                                  }
                                  className="p-1 btn-saved-action transition-colors cursor-pointer"
                                  title="Save name"
                                >
                                  <Check className="w-3.5 h-3.5 rename-check-icon" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPatIndex(null)}
                                  className="p-1 btn-saved-action transition-colors cursor-pointer"
                                  title="Cancel"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2 truncate flex-1 min-w-0">
                                <span className="w-2 h-2 rounded-full shrink-0 saved-item-dot"></span>
                                <span className="font-semibold font-mono text-xs saved-item-name truncate">
                                  {displayTag}
                                </span>
                                {entry.customName && (
                                  <span className="text-[11px] font-mono text-gray-500 truncate">
                                    ({entry.maskedSuffix})
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="flex items-center gap-1 shrink-0 ml-2">
                              {!isEditing && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingPatIndex(idx);
                                    setEditingPatNameInput(entry.customName || '');
                                  }}
                                  className="p-1 btn-saved-action text-gray-500 transition-colors cursor-pointer"
                                  title="Rename token"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeletePat(entry.token);
                                }}
                                className="p-1 hover:text-red-400 text-gray-500 transition-colors cursor-pointer"
                                title="Delete saved token"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <p className="text-xs text-gray-400 leading-relaxed">
                  Sign in via browser code using a GitHub OAuth App Client ID (with
                  Device Flow enabled in your GitHub OAuth App settings).
                </p>

                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1.5">
                    GitHub OAuth App Client ID
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={oauthClientId}
                      onChange={(e) => setOauthClientId(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          handleStartDeviceFlowWithClientId(oauthClientId);
                        }
                      }}
                      placeholder="Iv1.xxxxxxxxxxxxxxxx or Ov23lixxxxxxxxx"
                      className="flex-1 px-3.5 py-2.5 rounded-md bg-[#0d1117] border border-[#30363d] text-sm text-white focus:outline-none font-mono"
                    />
                    {!deviceFlowInfo && (
                      <button
                        type="button"
                        disabled={authLoading || !oauthClientId.trim()}
                        onClick={() =>
                          handleStartDeviceFlowWithClientId(oauthClientId)
                        }
                        className="py-2.5 px-4 rounded-md bg-blue-600 font-semibold text-xs transition flex items-center justify-center gap-2 cursor-pointer shrink-0"
                      >
                        {authLoading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Github className="w-4 h-4" />
                        )}
                        Get Login Code
                      </button>
                    )}
                  </div>
                </div>

                {deviceFlowInfo && (
                  <div className="p-4 rounded-md bg-[#0d1117] border border-[#30363d] text-center space-y-3">
                    <div className="text-xs text-gray-400">
                      Enter this code on GitHub to authorize:
                    </div>
                    <div className="text-2xl font-mono font-bold tracking-widest text-white bg-[#161b22] py-2 px-4 rounded-md inline-block border border-[#30363d]">
                      {deviceFlowInfo.user_code}
                    </div>
                    <div>
                      <a
                        href={deviceFlowInfo.verification_uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 px-3.5 py-2 rounded-md"
                      >
                        Open {deviceFlowInfo.verification_uri}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                    <div className="flex items-center justify-center gap-2 text-xs text-gray-400 pt-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin theme-spinner" />
                      Waiting for authorization in browser...
                    </div>
                  </div>
                )}

                {/* Saved OAuth App Client IDs List (Outside, directly below Client ID textbox) */}
                <div className="pt-2 border-t border-[#30363d]">
                  <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block mb-2">
                    Saved OAuth Client IDs:
                  </span>
                  {savedOAuths.length === 0 ? (
                    <p className="text-xs text-gray-500 italic p-3 border border-dashed border-[#30363d] rounded-md text-center">
                      No saved OAuth Client IDs yet. Authorize above and your Client ID will be saved here as &lt;username&gt;/Ov23••••xxxx.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {savedOAuths.map((entry, idx) => {
                        const isEditing = editingOAuthIndex === idx;
                        const displayTag = entry.customName
                          ? `${entry.username}/${entry.customName}`
                          : `${entry.username}/${entry.maskedSuffix}`;

                        return (
                          <div
                            key={`${entry.username}-${entry.clientId}-${idx}`}
                            onClick={() =>
                              !isEditing && handleSelectSavedOAuth(entry)
                            }
                            className="flex items-center justify-between p-2.5 rounded-md border border-[#30363d] bg-[#0d1117] hover:border-gray-500 cursor-pointer text-xs transition-all"
                          >
                            {isEditing ? (
                              <div
                                className="flex items-center gap-1.5 flex-1 min-w-0 mr-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className="text-xs font-mono text-gray-400 shrink-0">
                                  {entry.username}/
                                </span>
                                <input
                                  type="text"
                                  value={editingOAuthNameInput}
                                  onChange={(e) =>
                                    setEditingOAuthNameInput(e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      handleRenameOAuth(
                                        entry.clientId,
                                        editingOAuthNameInput
                                      );
                                    }
                                    if (e.key === 'Escape') {
                                      setEditingOAuthIndex(null);
                                    }
                                  }}
                                  placeholder={entry.maskedSuffix}
                                  autoFocus
                                  className="flex-1 bg-[#161b22] border border-[#30363d] rounded px-2 py-1 text-xs text-gray-200 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRenameOAuth(
                                      entry.clientId,
                                      editingOAuthNameInput
                                    )
                                  }
                                  className="p-1 btn-saved-action transition-colors cursor-pointer"
                                  title="Save name"
                                >
                                  <Check className="w-3.5 h-3.5 rename-check-icon" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingOAuthIndex(null)}
                                  className="p-1 btn-saved-action transition-colors cursor-pointer"
                                  title="Cancel"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2 truncate flex-1 min-w-0">
                                <span className="w-2 h-2 rounded-full shrink-0 saved-item-dot"></span>
                                <span className="font-semibold font-mono text-xs saved-item-name truncate">
                                  {displayTag}
                                </span>
                                {entry.customName && (
                                  <span className="text-[11px] font-mono text-gray-500 truncate">
                                    ({entry.maskedSuffix})
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="flex items-center gap-1 shrink-0 ml-2">
                              {!isEditing && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingOAuthIndex(idx);
                                    setEditingOAuthNameInput(entry.customName || '');
                                  }}
                                  className="p-1 btn-saved-action text-gray-500 transition-colors cursor-pointer"
                                  title="Rename Client ID"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteOAuth(entry.clientId);
                                }}
                                className="p-1 hover:text-red-400 text-gray-500 transition-colors cursor-pointer"
                                title="Delete saved Client ID"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>
      ) : (
        /* ==================== AUTHENTICATED WORKSPACE ==================== */
        <>
          <TabNav
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            packageCount={repoPackages.length}
            isDesktop={isDesktopEnv}
            isUnlinkedMode={isUnlinkedView}
          />

          <main className="w-full max-w-4xl relative z-10 space-y-6">
            {!selectedRepo && !reposLoading && (
              <div className="p-4 rounded-xl theme-warning-banner text-xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {repos.length > 0
                      ? 'No selectable repository found. Repositories with 0 commits (or without read/write access) cannot be selected because multi-PC locking requires at least 1 commit. Add an initial commit on GitHub and click Refresh.'
                      : 'No repositories found for this GitHub account yet. Create a repository with at least 1 commit and click Refresh.'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowSettingsModal(true)}
                    className="btn-modal-action px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer"
                  >
                    Open App Settings
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleSignInWithToken(authToken, { source: 'restore' })
                    }
                    className="btn-modal-action px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh
                  </button>
                </div>
              </div>
            )}

            {selectedRepo && (
              <>
                {/* ==================== TAB 1: UPLOAD FILES ==================== */}
                {activeTab === 'upload-files' && !isUnlinkedView && (
                  <div className="bg-[#161b22] border border-[#30363d] rounded-xl p-6 shadow-md space-y-6">
                    <div>
                      <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <FilePlus2 className="w-5 h-5 icon-upload" />
                        Upload Files as an Image
                      </h3>
                      <p className="text-xs text-gray-400 mt-1">
                        Select files or folders to package into an OCI container image and push to{' '}
                        <span className="text-white font-semibold">
                          {selectedRepo.full_name}
                        </span>
                        .
                      </p>
                    </div>

                    {/* File & Folder Dropzone */}
                    <div
                      onDragEnter={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (isScanningUploadDrop) return;
                        fileDragCounter.current += 1;
                        if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
                          setIsDraggingFiles(true);
                        }
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        fileDragCounter.current -= 1;
                        if (fileDragCounter.current <= 0) {
                          fileDragCounter.current = 0;
                          setIsDraggingFiles(false);
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                      }}
                      onDrop={async (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        fileDragCounter.current = 0;
                        setIsDraggingFiles(false);
                        if (isScanningUploadDrop) return;

                        const droppedFileObjs = Array.from(e.dataTransfer.files || []);
                        const nativePaths = droppedFileObjs
                          .map((f) => getNativeFilePath(f))
                          .filter((p): p is string => Boolean(p));

                        const seq = ++uploadScanSeqRef.current;

                        if (
                          nativePaths.length > 0 &&
                          window.electronAPI?.scanPathsForUpload
                        ) {
                          const scanId = `upload-drop-${Date.now()}-${seq}`;
                          uploadScanIdRef.current = scanId;
                          setIsScanningUploadDrop(true);
                          try {
                            await new Promise((r) =>
                              requestAnimationFrame(() => setTimeout(r, 0))
                            );
                            const scanned = await window.electronAPI.scanPathsForUpload(
                              nativePaths,
                              scanId
                            );
                            if (uploadScanSeqRef.current === seq && scanned.length > 0) {
                              handleUploadItemsAdded(scanned);
                            }
                          } catch (err: unknown) {
                            if (
                              !(
                                err instanceof Error &&
                                err.message === 'SCAN_ABORTED'
                              ) &&
                              uploadScanSeqRef.current === seq
                            ) {
                              setUploadError(
                                err instanceof Error ? err.message : String(err)
                              );
                            }
                          } finally {
                            if (uploadScanSeqRef.current === seq) {
                              uploadScanIdRef.current = null;
                              setIsScanningUploadDrop(false);
                            }
                          }
                          return;
                        }

                        const items = e.dataTransfer.items;
                        if (
                          items &&
                          items.length > 0 &&
                          typeof items[0].webkitGetAsEntry === 'function'
                        ) {
                          const topEntries: any[] = [];
                          for (let i = 0; i < items.length; i++) {
                            const ent = items[i].webkitGetAsEntry();
                            if (ent) topEntries.push(ent);
                          }

                          if (topEntries.length > 0) {
                            const abortCtrl = new AbortController();
                            uploadScanAbortRef.current = abortCtrl;
                            setIsScanningUploadDrop(true);

                            try {
                              await new Promise((r) =>
                                requestAnimationFrame(() => setTimeout(r, 0))
                              );
                              let stepCounter = 0;
                              const collectDirEntries = async (
                                dirEntry: any,
                                prefix = ''
                              ): Promise<DesktopRootFolderFileEntry[]> => {
                                if (
                                  abortCtrl.signal.aborted ||
                                  uploadScanSeqRef.current !== seq
                                ) {
                                  throw new Error('SCAN_ABORTED');
                                }
                                const out: DesktopRootFolderFileEntry[] = [];
                                const reader = dirEntry.createReader();
                                const readBatch = (): Promise<any[]> =>
                                  new Promise((resolve) => {
                                    reader.readEntries(
                                      (ents: any[]) => resolve(ents || []),
                                      () => resolve([])
                                    );
                                  });

                                let batch: any[] = [];
                                do {
                                  batch = await readBatch();
                                  for (const child of batch) {
                                    if (
                                      abortCtrl.signal.aborted ||
                                      uploadScanSeqRef.current !== seq
                                    ) {
                                      throw new Error('SCAN_ABORTED');
                                    }
                                    if (
                                      child.name === '.DS_Store' ||
                                      child.name === 'Thumbs.db'
                                    ) {
                                      continue;
                                    }
                                    stepCounter += 1;
                                    if (stepCounter % 25 === 0) {
                                      await new Promise((r) => setTimeout(r, 0));
                                    }
                                    const relPath = prefix
                                      ? `${prefix}/${child.name}`
                                      : child.name;
                                    if (child.isFile) {
                                      await new Promise<void>((resolve) => {
                                        child.file(
                                          (f: File) => {
                                            out.push({
                                              relativePath: relPath,
                                              name: child.name,
                                              size: f.size,
                                              mtime: Math.floor(
                                                f.lastModified / 1000
                                              ),
                                              rawFile: f,
                                            });
                                            resolve();
                                          },
                                          () => resolve()
                                        );
                                      });
                                    } else if (child.isDirectory) {
                                      const nested = await collectDirEntries(
                                        child,
                                        relPath
                                      );
                                      if (nested.length === 0) {
                                        out.push({
                                          relativePath: relPath,
                                          name: child.name,
                                          size: 0,
                                          mtime: Math.floor(Date.now() / 1000),
                                          isDirectory: true,
                                        });
                                      } else {
                                        for (let k = 0; k < nested.length; k++) {
                                          out.push(nested[k]);
                                        }
                                      }
                                    }
                                  }
                                } while (batch.length > 0);
                                return out;
                              };

                              const resultingItems: UploadSelectionItem[] = [];
                              for (const entry of topEntries) {
                                if (
                                  abortCtrl.signal.aborted ||
                                  uploadScanSeqRef.current !== seq
                                ) {
                                  throw new Error('SCAN_ABORTED');
                                }
                                if (entry.isFile) {
                                  await new Promise<void>((resolve) => {
                                    entry.file(
                                      (f: File) => {
                                        resultingItems.push({
                                          kind: 'file',
                                          name: f.name,
                                          size: f.size,
                                          mtime: Math.floor(f.lastModified / 1000),
                                          rawFile: f,
                                          files: [
                                            {
                                              relativePath: f.name,
                                              name: f.name,
                                              size: f.size,
                                              mtime: Math.floor(
                                                f.lastModified / 1000
                                              ),
                                              rawFile: f,
                                            },
                                          ],
                                        });
                                        resolve();
                                      },
                                      () => resolve()
                                    );
                                  });
                                } else if (entry.isDirectory) {
                                  const folderFiles = await collectDirEntries(
                                    entry,
                                    ''
                                  );
                                  const totalSize = folderFiles.reduce(
                                    (acc, f) => acc + f.size,
                                    0
                                  );
                                  resultingItems.push({
                                    kind: 'folder',
                                    name: entry.name,
                                    size: totalSize,
                                    files: folderFiles,
                                  });
                                }
                              }

                              if (
                                uploadScanSeqRef.current === seq &&
                                resultingItems.length > 0
                              ) {
                                handleUploadItemsAdded(resultingItems);
                              }
                            } catch {
                              // Aborted or failed
                            } finally {
                              if (uploadScanSeqRef.current === seq) {
                                uploadScanAbortRef.current = null;
                                setIsScanningUploadDrop(false);
                              }
                            }
                            return;
                          }
                        }

                        if (e.dataTransfer.files?.length) {
                          handleFilesAdded(e.dataTransfer.files);
                        }
                      }}
                      onClick={(e) => {
                        if (isScanningUploadDrop) return;
                        if ((e.target as HTMLElement).closest('button')) return;
                        setShowUploadPickerPrompt(true);
                      }}
                      className={`dropzone-container rounded-xl p-8 text-center transition select-none ${
                        isScanningUploadDrop ? 'cursor-default' : 'cursor-pointer'
                      } ${isDraggingFiles ? 'is-drag-over' : ''}`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        className="hidden"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          setShowUploadPickerPrompt(false);
                          if (e.target.files) {
                            handleFilesAdded(e.target.files);
                            e.target.value = '';
                          }
                        }}
                      />
                      <input
                        ref={uploadFolderInputRef}
                        type="file"
                        // @ts-expect-error webkitdirectory is supported across desktop browsers
                        webkitdirectory="true"
                        directory="true"
                        multiple
                        className="hidden"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          setShowUploadPickerPrompt(false);
                          handleUploadFallbackWebkitDirectory(e);
                        }}
                      />

                      {isScanningUploadDrop ? (
                        <div className="space-y-3 py-1">
                          <Loader2 className="w-8 h-8 icon-upload mx-auto animate-spin" />
                          <div className="text-sm font-semibold text-white">
                            Scanning folder...
                          </div>
                          <div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleAbortUploadScan();
                              }}
                              className="btn-modal-action px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <Upload className="w-8 h-8 icon-upload mx-auto mb-2.5 dropzone-icon transition-transform pointer-events-none" />
                          <div className="text-sm font-semibold text-white dropzone-title transition-colors pointer-events-none">
                            {isDraggingFiles
                              ? 'Drop files or folders here to select'
                              : 'Click to choose files or folders, or drag & drop here'}
                          </div>
                          <div className="text-xs text-gray-500 mt-1 pointer-events-none">
                            Select one or multiple files or folders from your device
                          </div>
                          <div className="mt-3 flex items-center justify-center gap-2.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setShowUploadPickerPrompt(false);
                                fileInputRef.current?.click();
                              }}
                              className="btn-modal-action px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <FileIcon className="w-3.5 h-3.5 icon-upload" />
                              Choose Files
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setShowUploadPickerPrompt(false);
                                handlePickUploadFolders();
                              }}
                              className="btn-modal-action px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Folder className="w-3.5 h-3.5 icon-upload" />
                              Choose Folder
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Upload Choice Modal (Triggered by Clicking Dropzone Area) — portaled to <body> so it covers the header too */}
                    {showUploadPickerPrompt && createPortal(
                      <div
                        className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
                        onClick={() => setShowUploadPickerPrompt(false)}
                      >
                        <div
                          className="bg-[#161b22] border border-[#30363d] rounded-xl p-6 max-w-sm w-full space-y-4 shadow-xl"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-between">
                            <h4 className="text-sm font-bold text-white flex items-center gap-2">
                              <Upload className="w-4 h-4 icon-upload" />
                              Choose from Device
                            </h4>
                            <button
                              type="button"
                              onClick={() => setShowUploadPickerPrompt(false)}
                              className="modal-close-btn p-1"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                          <p className="text-xs text-gray-400">
                            Select whether you want to choose individual files or a whole folder:
                          </p>
                          <div className="grid grid-cols-2 gap-3 pt-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setShowUploadPickerPrompt(false);
                                setTimeout(() => {
                                  fileInputRef.current?.click();
                                }, 20);
                              }}
                              className="btn-modal-action py-3 px-3 rounded-lg text-xs font-semibold flex flex-col items-center gap-2 cursor-pointer text-center"
                            >
                              <FileIcon className="w-6 h-6 icon-upload" />
                              <span>Choose Files</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setShowUploadPickerPrompt(false);
                                handlePickUploadFolders();
                              }}
                              className="btn-modal-action py-3 px-3 rounded-lg text-xs font-semibold flex flex-col items-center gap-2 cursor-pointer text-center"
                            >
                              <Folder className="w-6 h-6 icon-upload" />
                              <span>Choose Folder</span>
                            </button>
                          </div>
                        </div>
                      </div>,
                      document.body
                    )}

                    {/* Picked Files & Folders List */}
                    {pickedItems.length > 0 && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-gray-300">
                            Selected Items ({pickedItems.length}) — Total:{' '}
                            {formatBytes(
                              pickedItems.reduce((acc, item) => acc + item.size, 0)
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setPickedItems([]);
                              setExpandedUploadFolders(new Set());
                              setCustomImageName('');
                            }}
                            className="text-xs text-gray-400 hover:text-white cursor-pointer"
                          >
                            Clear all
                          </button>
                        </div>

                        <div className="max-h-72 overflow-y-auto divide-y divide-[#30363d] bg-[#0d1117] rounded-md border border-[#30363d]">
                          {pickedItems.map((item, idx) => {
                            const isExpanded = expandedUploadFolders.has(idx);
                            const isLoadingFiles = loadingUploadFolders.has(idx);

                            return (
                              <div
                                key={`${item.kind}-${item.name}-${idx}`}
                                className="px-3.5 py-2.5 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    {item.kind === 'folder' ? (
                                      <Folder className="w-4 h-4 icon-upload shrink-0" />
                                    ) : (
                                      <FileIcon className="w-4 h-4 icon-upload shrink-0" />
                                    )}
                                    <span className="truncate text-white font-medium">
                                      {item.name}
                                    </span>
                                    {item.kind === 'folder' && (
                                      <span className="text-[10px] px-2 py-0.5 rounded border border-[#30363d] bg-[#161b22] text-gray-300 font-medium shrink-0">
                                        {formatFolderSummaryBadge(item.files, 'Folder')}
                                      </span>
                                    )}
                                    <span className="text-gray-500 shrink-0">
                                      ({formatBytes(item.size)})
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    {item.kind === 'folder' && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleToggleUploadFolderExpand(idx)
                                        }
                                        className="btn-modal-action text-xs px-2 py-1 rounded flex items-center gap-1 cursor-pointer"
                                      >
                                        {isLoadingFiles ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin theme-spinner" />
                                        ) : isExpanded ? (
                                          <ChevronDown className="w-3.5 h-3.5" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5" />
                                        )}
                                        Files
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleRemovePickedItem(idx)}
                                      className="modal-close-btn p-1"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {item.kind === 'folder' && isExpanded && (
                                  <SubfolderFileTree
                                    files={item.files}
                                    iconClassName="icon-upload"
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Image / Package Name Input */}
                    {pickedItems.length > 0 && (
                      <div className="p-4 rounded-md bg-[#0d1117] border border-[#30363d] space-y-4">
                        <div>
                          <label className="block text-xs font-semibold text-gray-200 mb-1">
                            Image & Package Name
                          </label>
                          <input
                            type="text"
                            value={customImageName}
                            onChange={(e) => setCustomImageName(e.target.value)}
                            placeholder={
                              pickedItems.length === 1
                                ? pickedItems[0].name
                                : 'Enter a name for this multi-item image (e.g. release-bundle)'
                            }
                            className="w-full px-3.5 py-2 rounded-md bg-[#161b22] border border-[#30363d] text-sm text-white focus:outline-none"
                          />
                        </div>

                        {fileNamingValidation.valid ? (
                          <div className="flex flex-wrap items-center gap-2 text-xs bg-[#161b22] px-3.5 py-2.5 rounded-md border border-[#30363d]">
                            <span className="text-gray-400 shrink-0">
                              Resulting Package & Image Name:
                            </span>
                            <code className="text-white font-mono font-semibold break-all">
                              ghcr.io/{selectedRepo.owner.login.toLowerCase()}/
                              {fileNamingValidation.ociPackageName}
                            </code>
                          </div>
                        ) : (
                          <div className="text-xs text-gray-400 flex items-center gap-1.5">
                            <Info className="w-4 h-4 shrink-0" />
                            {fileNamingValidation.error}
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={!fileNamingValidation.valid || !!uploadProgress}
                          onClick={handleOpenUploadVersionModal}
                          className="w-full py-2.5 px-4 rounded-md bg-blue-600 font-semibold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Upload className="w-4 h-4" />
                          Create Image &quot;
                          {fileNamingValidation.ociPackageName || '...'}&quot;
                        </button>
                      </div>
                    )}

                    {uploadError && !showUploadVersionModal && (
                      <div className="p-3 rounded-md theme-error-banner text-xs flex items-center justify-between gap-2">
                        <div className="flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{uploadError}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setUploadError(null)}
                          className="modal-close-btn p-1 shrink-0"
                          aria-label="Dismiss error"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    {uploadSuccess && (
                      <div className="p-3.5 rounded-md theme-success-banner text-xs flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <div>
                            <span className="font-semibold">
                              Image &quot;{uploadSuccess.packageName}:{uploadSuccess.tag}&quot; uploaded!
                            </span>{' '}
                            ({uploadSuccess.fileCount} file(s), compressed size{' '}
                            {formatBytes(uploadSuccess.compressedSize)})
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setActiveTab('packages')}
                            className="btn-modal-action px-2.5 py-1 rounded-md font-medium cursor-pointer"
                          >
                            View in Packages →
                          </button>
                          <button
                            type="button"
                            onClick={() => setUploadSuccess(null)}
                            className="modal-close-btn p-1"
                            aria-label="Dismiss notice"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ==================== TAB 2: SYNC ROOT FOLDER ==================== */}
                {activeTab === 'sync-folder' && !isUnlinkedView && (
                  <div className="bg-[#161b22] border border-[#30363d] rounded-xl p-6 shadow-md space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h3 className="text-base font-bold text-white flex items-center gap-2">
                          <FolderSync className="w-5 h-5 icon-sync" />
                          Sync Root Folder
                        </h3>
                        <p className="text-xs text-gray-400 mt-1">
                          Choose a root folder on your computer and press{' '}
                          <span className="text-white font-semibold">Sync Folder</span>.
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          ref={fallbackFolderInputRef}
                          type="file"
                          // @ts-expect-error webkitdirectory is standard across desktop browsers
                          webkitdirectory="true"
                          directory="true"
                          multiple
                          className="hidden"
                          onChange={handleFallbackWebkitDirectory}
                        />
                        {rootScan && (
                          <button
                            type="button"
                            disabled={isSyncingFolder}
                            onClick={handleRescanRootFolder}
                            onMouseEnter={() =>
                              isScanningFolder && setIsHoveringScanAbort(true)
                            }
                            onMouseLeave={() => setIsHoveringScanAbort(false)}
                            title={
                              isScanningFolder
                                ? 'Click to abort scanning'
                                : 'Rescan root folder'
                            }
                            className="btn-modal-action px-3 py-2 rounded-md text-xs font-semibold inline-grid items-center justify-items-center cursor-pointer transition-colors"
                          >
                            <span
                              className={`col-start-1 row-start-1 flex items-center justify-center gap-1.5 ${
                                !isScanningFolder
                                  ? 'visible'
                                  : 'invisible pointer-events-none select-none'
                              }`}
                            >
                              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                              <span>Rescan</span>
                            </span>
                            <span
                              className={`col-start-1 row-start-1 flex items-center justify-center gap-1.5 ${
                                isScanningFolder && !isHoveringScanAbort
                                  ? 'visible'
                                  : 'invisible pointer-events-none select-none'
                              }`}
                            >
                              <Loader2 className="w-3.5 h-3.5 animate-spin theme-spinner shrink-0" />
                              <span>Scanning...</span>
                            </span>
                            <span
                              className={`col-start-1 row-start-1 flex items-center justify-center gap-1.5 ${
                                isScanningFolder && isHoveringScanAbort
                                  ? 'visible'
                                  : 'invisible pointer-events-none select-none'
                              }`}
                            >
                              <X className="w-3.5 h-3.5 shrink-0" />
                              <span>Cancel</span>
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSyncingFolder || isScanningFolder}
                          onClick={handlePickRootFolder}
                          className="px-4 py-2 rounded-md btn-sync-green text-xs font-semibold text-white flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Folder className="w-4 h-4" />
                          {rootScan ? 'Change Root Folder' : 'Choose Root Folder'}
                        </button>
                      </div>
                    </div>

                    {syncError && (
                      <div className="p-3.5 rounded-md theme-error-banner text-xs flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{syncError}</span>
                      </div>
                    )}

                    {!rootScan ? (
                      <div
                        onClick={() => {
                          if (!isScanningFolder) {
                            handlePickRootFolder();
                          }
                        }}
                        className={`dropzone-container dropzone-container-sync rounded-xl p-10 text-center transition select-none ${
                          isScanningFolder ? 'cursor-default' : 'cursor-pointer'
                        }`}
                      >
                        {isScanningFolder ? (
                          <div className="space-y-3 py-1">
                            <Loader2 className="w-9 h-9 icon-sync mx-auto animate-spin" />
                            <div className="text-sm font-semibold text-white">
                              Scanning root folder...
                            </div>
                            <div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleAbortScan();
                                }}
                                className="btn-modal-action px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <X className="w-3.5 h-3.5" />
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <HardDrive className="w-9 h-9 icon-sync mx-auto mb-3 dropzone-icon transition-transform pointer-events-none" />
                            <div className="text-sm font-semibold text-white dropzone-title transition-colors pointer-events-none">
                              Click to Choose a Root Folder to Scan
                            </div>
                            <p className="text-xs text-gray-500 max-w-md mx-auto mt-1 pointer-events-none">
                              Detects all direct files and immediate sub-folders and prepares
                              an OCI package image for each one.
                            </p>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0d1117] px-4 py-3 rounded-md border border-[#30363d]">
                          <div className="flex items-center gap-2 min-w-0">
                            <Folder className="w-4 h-4 icon-sync shrink-0" />
                            <span className="text-xs text-gray-400">Root Folder:</span>
                            <code className="text-xs text-white font-mono truncate">
                              {rootScan.rootFolderPath}
                            </code>
                          </div>
                          <div className="flex items-center gap-3 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedSyncIndices(
                                  new Set(rootScan.items.map((_, i) => i))
                                )
                              }
                              className="text-gray-300 hover:text-white font-semibold cursor-pointer"
                            >
                              Select All ({rootScan.items.length})
                            </button>
                            <span className="text-gray-600">|</span>
                            <button
                              type="button"
                              onClick={() => setSelectedSyncIndices(new Set())}
                              className="text-gray-400 hover:text-gray-200 cursor-pointer"
                            >
                              None
                            </button>
                            <span className="text-gray-600">|</span>
                            <button
                              type="button"
                              disabled={isSyncingFolder || isScanningFolder}
                              onClick={handleRemoveRootFolder}
                              title="Remove root folder"
                              className="text-gray-400 hover:text-red-400 flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                              Remove
                            </button>
                          </div>
                        </div>

                        {rootScan.items.length === 0 ? (
                          <div className="p-8 text-center text-xs text-gray-500 bg-[#0d1117] rounded-md border border-[#30363d]">
                            The selected root folder is empty. Add files or sub-folders
                            and click Rescan.
                          </div>
                        ) : (
                          <div className="divide-y divide-[#30363d] bg-[#0d1117] rounded-md border border-[#30363d] overflow-hidden">
                            {rootScan.items.map((item, idx) => {
                              const ociName = toOciImageName(item.name);
                              const isChecked = selectedSyncIndices.has(idx);
                              const isExpanded = expandedSubfolders.has(idx);
                              const isLoadingFiles = loadingSubfolders.has(idx);
                              const status = syncStatuses[idx];

                              return (
                                <div
                                  key={`${item.kind}-${item.name}-${idx}`}
                                  className="p-3.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={isChecked}
                                        disabled={isSyncingFolder}
                                        onChange={() => {
                                          const next = new Set(selectedSyncIndices);
                                          if (next.has(idx)) next.delete(idx);
                                          else next.add(idx);
                                          setSelectedSyncIndices(next);
                                        }}
                                        className="custom-checkbox shrink-0"
                                      />

                                      {item.kind === 'root-file' ? (
                                        <FileIcon className="w-4 h-4 icon-upload shrink-0" />
                                      ) : (
                                        <Folder className="w-4 h-4 icon-sync shrink-0" />
                                      )}

                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="text-xs font-semibold text-white">
                                            {item.name}
                                          </span>
                                          <span className="text-[10px] px-2 py-0.5 rounded border border-[#30363d] bg-[#161b22] text-gray-300 font-medium">
                                            {item.kind === 'root-file'
                                              ? 'Root File → 1 Image'
                                              : `${formatFolderSummaryBadge(
                                                  item.files,
                                                  'Sub-folder'
                                                )} → 1 Image`}
                                          </span>
                                          <span className="text-xs text-gray-500">
                                            ({formatBytes(item.size)})
                                          </span>
                                        </div>

                                        <div className="text-[11px] text-gray-400 font-mono mt-0.5">
                                          Package / Image:{' '}
                                          <span className="text-white font-semibold">
                                            {ociName}
                                          </span>
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2">
                                      {status?.state === 'uploading' && (
                                        <span className="text-xs text-gray-300 flex items-center gap-1.5">
                                          <Loader2 className="w-3.5 h-3.5 animate-spin theme-spinner" />
                                          {status.percent ?? 0}%
                                        </span>
                                      )}
                                      {status?.state === 'done' && (
                                        <span className="text-xs status-badge-valid px-2 py-0.5 rounded flex items-center gap-1 font-medium">
                                          <CheckCircle2 className="w-3.5 h-3.5" />
                                          Synced
                                        </span>
                                      )}
                                      {status?.state === 'skipped' && (
                                        <span className="text-xs px-2 py-0.5 rounded border border-[#30363d] bg-[#161b22] text-gray-400 font-medium">
                                          Skipped
                                        </span>
                                      )}
                                      {status?.state === 'error' && (
                                        <span
                                          title={status.message}
                                          className="text-xs status-badge-error px-2 py-0.5 rounded flex items-center gap-1"
                                        >
                                          <AlertCircle className="w-3.5 h-3.5" />
                                          Failed
                                        </span>
                                      )}

                                      {item.kind === 'root-subfolder' && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleToggleSubfolderExpand(idx)
                                          }
                                          className="btn-modal-action text-xs px-2 py-1 rounded flex items-center gap-1 cursor-pointer"
                                        >
                                          {isLoadingFiles ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin theme-spinner" />
                                          ) : isExpanded ? (
                                            <ChevronDown className="w-3.5 h-3.5" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5" />
                                          )}
                                          Files
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {status?.state === 'error' && status.message && (
                                    <div className="mt-2 text-[11px] theme-error-banner px-3 py-1.5 rounded">
                                      {status.message}
                                    </div>
                                  )}

                                  {item.kind === 'root-subfolder' && isExpanded && (
                                    <SubfolderFileTree files={item.files} />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {syncBatchSummary && (
                          <div className="p-3.5 rounded-md theme-success-banner text-xs flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <div>
                                <span className="font-semibold">
                                  Synced {syncBatchSummary.syncedCount} image
                                  {syncBatchSummary.syncedCount === 1 ? '' : 's'}!
                                </span>
                                {syncBatchSummary.replacedCount > 0 && (
                                  <span>
                                    {' '}
                                    ({syncBatchSummary.replacedCount} old version
                                    {syncBatchSummary.replacedCount === 1 ? '' : 's'}{' '}
                                    replaced)
                                  </span>
                                )}
                                {syncBatchSummary.skippedCount > 0 && (
                                  <span>
                                    {' '}
                                    ({syncBatchSummary.skippedCount} skipped)
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setActiveTab('packages')}
                                className="btn-modal-action px-2.5 py-1 rounded-md font-medium cursor-pointer"
                              >
                                View in Packages →
                              </button>
                              <button
                                type="button"
                                onClick={() => setSyncBatchSummary(null)}
                                className="modal-close-btn p-1"
                                aria-label="Dismiss sync notice"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        )}

                        {rootScan.items.length > 0 && (
                          <button
                            type="button"
                            disabled={isSyncingFolder || selectedSyncIndices.size === 0}
                            onClick={handleOpenSyncReviewModal}
                            className="w-full py-3 px-5 rounded-md btn-sync-green font-semibold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <FolderSync className="w-4 h-4" />
                            Sync Folder — Review &amp; Upload {selectedSyncIndices.size}{' '}
                            Image{selectedSyncIndices.size === 1 ? '' : 's'} to Repo Packages
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* ==================== TAB 3: REPO PACKAGES ==================== */}
                {(activeTab === 'packages' || isUnlinkedView) && (
                  <div className="bg-[#161b22] border border-[#30363d] rounded-xl p-6 shadow-md space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-base font-bold text-white flex items-center gap-2">
                          <Layers className="w-5 h-5 icon-packages" />
                          {isUnlinkedView
                            ? 'Unlinked Packages'
                            : `Packages in ${selectedRepo.full_name}`}
                        </h3>
                        <p className="text-xs text-gray-400 mt-0.5">
                          {isUnlinkedView
                            ? 'Container packages on your GitHub account not linked to any repository. Inspect layers, download & extract, or remove packages.'
                            : 'Search packages or files inside images, inspect layers, download & extract, or remove packages.'}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={packagesLoading}
                          onClick={() => refreshPackages({ clearTransientNotices: true })}
                          className="btn-modal-action px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              packagesLoading ? 'animate-spin' : ''
                            }`}
                          />
                          Refresh
                        </button>
                      </div>
                    </div>

                    {(() => {
                      type MergedPackageEntry =
                        | { kind: 'pkg'; pkg: GitHubPackageItem }
                        | {
                            kind: 'tombstone';
                            tombstone: {
                              pkg: GitHubPackageItem;
                              index: number;
                              message: string;
                            };
                          };

                      const mergeWithTombstones = (
                        baseList: GitHubPackageItem[]
                      ): MergedPackageEntry[] => {
                        const seenPkgKeys = new Set<string>();
                        const entries: MergedPackageEntry[] = baseList.map((pkg) => {
                          const key = pkg.name.toLowerCase();
                          const tombstone = deletedPkgTombstones[key];
                          if (tombstone) {
                            seenPkgKeys.add(key);
                            return { kind: 'tombstone', tombstone };
                          }
                          return { kind: 'pkg', pkg };
                        });

                        const missingTombstones = Object.values(
                          deletedPkgTombstones
                        )
                          .filter((t) => !seenPkgKeys.has(t.pkg.name.toLowerCase()))
                          .sort((a, b) => a.index - b.index);

                        for (const tombstone of missingTombstones) {
                          const insertAt = Math.max(
                            0,
                            Math.min(tombstone.index, entries.length)
                          );
                          entries.splice(insertAt, 0, {
                            kind: 'tombstone',
                            tombstone,
                          });
                        }

                        return entries;
                      };

                      const rawMergedEntries: MergedPackageEntry[] =
                        mergeWithTombstones(repoPackages);
                      const seenMergedNames = new Set<string>();
                      const mergedEntries: MergedPackageEntry[] = rawMergedEntries.filter(
                        (entry) => {
                          const nameKey =
                            entry.kind === 'tombstone'
                              ? entry.tombstone.pkg.name.toLowerCase()
                              : entry.pkg.name.toLowerCase();
                          if (seenMergedNames.has(nameKey)) return false;
                          seenMergedNames.add(nameKey);
                          return true;
                        }
                      );

                      const renderRepoPackageCard = ({
                        pkg,
                        allVersions,
                        displayedVersions,
                        q,
                        allowDelete,
                        allowInspect = true,
                        showVersionCount = true,
                        isIndexCard = false,
                        displayTitleOverride,
                        headerMetaNote,
                      }: {
                        pkg: GitHubPackageItem;
                        allVersions: GitHubPackageVersion[];
                        displayedVersions: GitHubPackageVersion[];
                        q: string;
                        allowDelete: boolean;
                        allowInspect?: boolean;
                        showVersionCount?: boolean;
                        isIndexCard?: boolean;
                        displayTitleOverride?: string;
                        headerMetaNote?: string;
                      }) => {
                        const pkgKey = pkg.name.toLowerCase();
                        const shortPkgHeaderName = truncateTagForDisplay(pkg.name, 36);
                        const shortPkgVersionName = truncateTagForDisplay(pkg.name, 22);
                        const settingsUrl = getPackageSettingsUrl(pkg);
                        const outerCardClass = isIndexCard
                          ? 'p-4 rounded-md theme-index-card space-y-3'
                          : 'p-4 rounded-md bg-[#0d1117] border border-[#30363d] space-y-3';
                        const versionCardClass = isIndexCard
                          ? 'p-3 rounded-md theme-index-version-row space-y-2.5'
                          : 'p-3 rounded-md bg-[#161b22] border border-[#30363d] space-y-2.5';

                        return (
                          <div
                            key={isIndexCard ? `idx-${pkg.id}` : `pkg-${pkg.id}-${pkgKey}`}
                            className={outerCardClass}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-2 flex-wrap min-w-0 flex-1">
                                <Package className="w-4 h-4 icon-packages shrink-0" />
                                {displayTitleOverride ? (
                                  <>
                                    <span
                                      className="text-sm font-bold text-gray-300 truncate max-w-full"
                                      title={displayTitleOverride}
                                    >
                                      {truncateTagForDisplay(displayTitleOverride, 40)}
                                    </span>
                                    <span
                                      className="text-[11px] font-mono text-gray-400 truncate max-w-full"
                                      title={pkg.name}
                                    >
                                      ({shortPkgHeaderName})
                                    </span>
                                  </>
                                ) : (
                                  <span
                                    className="text-sm font-bold text-white font-mono truncate max-w-full"
                                    title={pkg.name}
                                  >
                                    {shortPkgHeaderName}
                                  </span>
                                )}
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded border ${
                                    pkg.visibility === 'private'
                                      ? 'status-badge-warning'
                                      : 'status-badge-valid'
                                  }`}
                                >
                                  {pkg.visibility === 'private' && (
                                    <Lock className="w-2.5 h-2.5 inline mr-1" />
                                  )}
                                  {pkg.visibility}
                                </span>
                                {showVersionCount && (
                                  <span className="text-[10px] px-2 py-0.5 rounded border border-[#30363d] bg-[#161b22] text-gray-300 font-medium">
                                    {allVersions.length} version
                                    {allVersions.length === 1 ? '' : 's'}
                                  </span>
                                )}
                                <a
                                  href={settingsUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Open package settings on GitHub (e.g. to change Private/Public visibility)"
                                  className="text-[11px] text-gray-400 hover:text-white inline-flex items-center gap-1 underline"
                                >
                                  Visibility Settings
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </div>

                              {headerMetaNote && (
                                <span className="text-[11px] text-gray-400 ml-auto text-right">
                                  {headerMetaNote}
                                </span>
                              )}

                              {allowDelete && (
                                <button
                                  type="button"
                                  disabled={deletingPkgName === pkg.name}
                                  onClick={() => {
                                    setConfirmDeleteVersion(null);
                                    setConfirmDeletePkg(pkg);
                                  }}
                                  className="btn-modal-action px-2.5 py-1 rounded-md text-xs hover:text-red-400 transition cursor-pointer flex items-center gap-1.5"
                                  title="Remove entire package and all its versions from GitHub"
                                >
                                  {deletingPkgName === pkg.name ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3.5 h-3.5" />
                                  )}
                                  Remove Package
                                </button>
                              )}
                            </div>

                            {renderInlineNotice(pkgNotices[pkgKey], () =>
                              dismissPkgNotice(pkgKey)
                            )}

                            {displayedVersions.length === 0 ? (
                              <div className="p-3 rounded-md bg-[#161b22] border border-[#30363d] text-xs text-gray-500">
                                No tagged or untagged versions returned for this package.
                              </div>
                            ) : (
                              <div className="space-y-2">
                                {displayedVersions.map((version) => {
                                  const vKey = makeVersionStateKey(pkg.name, version.name);
                                  const info = getVersionReferenceInfo(version);
                                  const details = inspectedByKey[vKey];
                                  const hasMatchingInnerFile = Boolean(
                                    q &&
                                      details?.files?.some((f) =>
                                        f.path.toLowerCase().includes(q)
                                      )
                                  );
                                  const isDetailsExpanded =
                                    expandedVersionKeys.has(vKey) || hasMatchingInnerFile;
                                  const pullCmd = `docker pull ghcr.io/${pkg.owner.login.toLowerCase()}/${pkg.name}${info.pullSuffix}`;
                                  const displayPullCmd = `docker pull ghcr.io/${pkg.owner.login.toLowerCase()}/${shortPkgVersionName}${info.displayPullSuffix}`;
                                  const fullVersionTitle = info.isUntagged
                                    ? `${pkg.name} (untagged · ${version.name})`
                                    : `${pkg.name}:${info.tags.join(', ')}`;
                                  const displayVersionTitle = info.isUntagged
                                    ? `${shortPkgVersionName} (untagged · ${info.shortDigest})`
                                    : `${shortPkgVersionName}:${info.shortTagsLabel}`;
                                  const uploadedAt = version.created_at
                                    ? formatDisplayDateTime(
                                        version.created_at,
                                        settings.clockFormat,
                                        settings.dateFormat
                                      )
                                    : '';

                                  return (
                                    <div key={version.id} className={versionCardClass}>
                                      <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="space-y-1 min-w-0 flex-1">
                                          <div className="flex items-center gap-2 min-w-0">
                                            <code
                                              className="text-xs font-bold text-white font-mono truncate min-w-0"
                                              title={fullVersionTitle}
                                            >
                                              {displayVersionTitle}
                                            </code>
                                            {uploadedAt && (
                                              <span className="text-[11px] text-gray-500 shrink-0 whitespace-nowrap">
                                                {uploadedAt}
                                              </span>
                                            )}
                                          </div>

                                          <div className="flex items-center gap-2 text-[11px] text-gray-500 font-mono min-w-0">
                                            <span className="truncate" title={pullCmd}>
                                              {displayPullCmd}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() => copyToClipboard(pullCmd)}
                                              className="text-gray-400 hover:text-white cursor-pointer shrink-0"
                                              title="Copy docker pull command"
                                            >
                                              {copiedText === pullCmd ? (
                                                <Check className="w-3.5 h-3.5 rename-check-icon" />
                                              ) : (
                                                <Copy className="w-3.5 h-3.5" />
                                              )}
                                            </button>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-2 flex-wrap shrink-0">
                                          {allowInspect && (
                                            <VersionInspectButton
                                              details={details}
                                              isIndexing={indexingKeys.has(vKey)}
                                              isScanning={inspectingKey === vKey}
                                              scanProgress={inspectProgress}
                                              isExpanded={isDetailsExpanded}
                                              disableLoad={inspectingKey !== null}
                                              onToggleExpand={() =>
                                                handleToggleVersionExpand(vKey)
                                              }
                                              onLoadFiles={() =>
                                                handleLoadVersionFiles(
                                                  pkg.name,
                                                  pkg.owner.login,
                                                  version
                                                )
                                              }
                                              onCancelScan={handleCancelInspect}
                                            />
                                          )}

                                          <button
                                            type="button"
                                            disabled={downloadingKey !== null}
                                            onClick={() =>
                                              handleDownloadVersion(pkg, version)
                                            }
                                            className="px-3 py-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                                          >
                                            {downloadingKey === vKey ? (
                                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            ) : (
                                              <Download className="w-3.5 h-3.5" />
                                            )}
                                            Download & Extract
                                          </button>

                                          {downloadingKey === vKey && (
                                            <button
                                              type="button"
                                              onClick={handleCancelDownload}
                                              className="btn-modal-action px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1 cursor-pointer"
                                              title="Cancel active download"
                                            >
                                              <X className="w-3.5 h-3.5" />
                                              Cancel
                                            </button>
                                          )}

                                          {allowDelete && (
                                            <button
                                              type="button"
                                              disabled={deletingVersionKey === vKey}
                                              onClick={() => {
                                                setConfirmDeletePkg(null);
                                                setConfirmDeleteVersion({
                                                  pkg,
                                                  version,
                                                });
                                              }}
                                              className="btn-modal-action p-1.5 rounded-md hover:text-red-400 transition cursor-pointer"
                                              title="Remove this version from GitHub"
                                            >
                                              {deletingVersionKey === vKey ? (
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                              ) : (
                                                <Trash2 className="w-4 h-4" />
                                              )}
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      {downloadingKey === vKey && downloadProgress && (
                                        <div className="space-y-1.5">
                                          <div className="flex justify-between text-xs text-gray-300">
                                            <span>{downloadProgress.message}</span>
                                            <span>{downloadProgress.percent}%</span>
                                          </div>
                                          <div className="w-full h-2 bg-[#0d1117] rounded-full overflow-hidden border border-[#30363d]">
                                            <div
                                              className="h-full tab-indicator transition-all duration-300"
                                              style={{
                                                width: `${downloadProgress.percent}%`,
                                              }}
                                            />
                                          </div>
                                        </div>
                                      )}

                                      {renderInlineNotice(
                                        versionNotices[vKey],
                                        () => dismissVersionNotice(vKey)
                                      )}

                                      {allowInspect && details && isDetailsExpanded && (
                                        <VersionFileDetailsPanel
                                          details={details}
                                          highlightQuery={q}
                                          containerBgClass="bg-[#0d1117]"
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      };

                      return (
                        <>
                          {/* Search Bar (Searches Package Names, Original Names, and Files Inside Images) */}
                          {repoPackages.length > 0 && (
                            <div className="relative">
                              <Search className="w-4 h-4 text-gray-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={packageSearch}
                                onChange={(e) => setPackageSearch(e.target.value)}
                                placeholder="Search by package name or file name inside images (e.g. config.json, .pdf)..."
                                className="w-full pl-10 pr-9 py-2 rounded-md bg-[#0d1117] border border-[#30363d] text-xs text-white focus:outline-none"
                              />
                              {packageSearch && (
                                <button
                                  type="button"
                                  onClick={() => setPackageSearch('')}
                                  className="modal-close-btn absolute right-2.5 top-1/2 -translate-y-1/2 p-1"
                                  title="Clear search"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}

                          {packagesError && (
                            <div className="p-3.5 rounded-md theme-error-banner text-xs">
                              {packagesError}
                            </div>
                          )}

                          {packagesLoading ? (
                            <div
                              key="packages-loading"
                              className="p-12 flex flex-col items-center justify-center text-gray-400 gap-2"
                            >
                              <Loader2 className="w-6 h-6 animate-spin theme-spinner" />
                              <span className="text-xs">Loading packages from GitHub...</span>
                            </div>
                          ) : mergedEntries.length === 0 ? (
                            <div
                              key="packages-empty"
                              className="p-10 rounded-md bg-[#0d1117] border border-[#30363d] text-center space-y-2"
                            >
                              <Package className="w-8 h-8 text-gray-500 mx-auto" />
                              <div className="text-sm font-semibold text-gray-300">
                                {isUnlinkedView
                                  ? 'No unlinked packages found'
                                  : `No packages linked to ${selectedRepo.full_name} yet`}
                              </div>
                              <p className="text-xs text-gray-500 max-w-md mx-auto">
                                {isUnlinkedView
                                  ? 'All container packages on your GitHub account are currently linked to a repository (or none exist yet). Choose a repository in App Settings to manage repo packages.'
                                  : 'Use the "Upload Files" or "Sync Root Folder" tabs to create and push your first container package image.'}
                              </p>
                            </div>
                          ) : (
                            <div key="packages-list" className="space-y-3">
                              {mergedEntries
                                .filter((entry) => {
                                  const q = packageSearch.trim().toLowerCase();
                                  if (!q) return true;
                                  if (entry.kind === 'tombstone') {
                                    return entry.tombstone.pkg.name
                                      .toLowerCase()
                                      .includes(q);
                                  }
                                  const { pkg } = entry;
                                  if (pkg.name.toLowerCase().includes(q)) return true;
                                  const versions =
                                    packageVersionsMap[pkg.name.toLowerCase()] || [];
                                  return versions.some((v) => {
                                    const tags = v.metadata?.container?.tags || [];
                                    if (tags.some((t) => t.toLowerCase().includes(q))) {
                                      return true;
                                    }
                                    if (v.name.toLowerCase().includes(q)) return true;
                                    const details =
                                      inspectedByKey[
                                        makeVersionStateKey(pkg.name, v.name)
                                      ];
                                    if (!details) return false;
                                    return (
                                      details.originalName?.toLowerCase().includes(q) ||
                                      details.files?.some((f) =>
                                        f.path.toLowerCase().includes(q)
                                      )
                                    );
                                  });
                                })
                                .map((entry) => {
                                  if (entry.kind === 'tombstone') {
                                    const { tombstone } = entry;
                                    return (
                                      <div
                                        key={`deleted-${tombstone.pkg.name.toLowerCase()}`}
                                        className="p-4 rounded-md theme-success-banner text-xs flex items-center justify-between gap-3"
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                                          <span className="font-semibold break-words [overflow-wrap:anywhere]">
                                            {tombstone.message}
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            dismissDeletedTombstone(tombstone.pkg.name)
                                          }
                                          className="modal-close-btn p-1 shrink-0 cursor-pointer"
                                          title="Dismiss confirmation"
                                        >
                                          <X className="w-4 h-4" />
                                        </button>
                                      </div>
                                    );
                                  }

                                  const { pkg } = entry;
                                  const pkgKey = pkg.name.toLowerCase();
                                  const q = packageSearch.trim().toLowerCase();
                                  const pkgMatchesDirectly =
                                    !q || pkgKey.includes(q);
                                  const allVersions =
                                    packageVersionsMap[pkgKey] || [];
                                  const displayedVersions = pkgMatchesDirectly
                                    ? allVersions
                                    : allVersions.filter((v) => {
                                        const tags = v.metadata?.container?.tags || [];
                                        if (
                                          tags.some((t) => t.toLowerCase().includes(q))
                                        ) {
                                          return true;
                                        }
                                        if (v.name.toLowerCase().includes(q)) return true;
                                        const details =
                                          inspectedByKey[
                                            makeVersionStateKey(pkg.name, v.name)
                                          ];
                                        return Boolean(
                                          details?.originalName
                                            ?.toLowerCase()
                                            .includes(q) ||
                                            details?.files?.some((f) =>
                                              f.path.toLowerCase().includes(q)
                                            )
                                        );
                                      });
                                  return renderRepoPackageCard({
                                    pkg,
                                    allVersions,
                                    displayedVersions,
                                    q,
                                    allowDelete: true,
                                    isIndexCard: false,
                                  });
                                })}
                            </div>
                          )}

                          {!packagesLoading &&
                            !isUnlinkedView &&
                            (repoIndexPkg || repoIndexNotice || repoIndexUpdating) && (
                            <div className="border-t border-[#30363d] pt-5 mt-5 space-y-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setIsRepoIndexExpanded((prev) => !prev)
                                }
                                aria-expanded={isRepoIndexExpanded}
                                className="w-full flex flex-wrap items-center justify-between gap-2 py-1 px-1.5 -mx-1.5 rounded-md text-xs text-gray-400 hover:text-white hover:bg-[#21262d] transition cursor-pointer"
                              >
                                <span className="font-semibold flex items-center gap-1.5">
                                  {isRepoIndexExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                                  )}
                                  <Layers className="w-3.5 h-3.5 shrink-0" />
                                  Repository File Index
                                </span>
                                {repoIndexUpdating && (
                                  <span className="text-[11px] flex items-center gap-1.5">
                                    <Loader2 className="w-3 h-3 animate-spin theme-spinner" />
                                    Updating index...
                                  </span>
                                )}
                              </button>

                              {repoIndexNotice &&
                                renderInlineNotice(repoIndexNotice, () =>
                                  setRepoIndexNotice(null)
                                )}

                              {isRepoIndexExpanded &&
                                repoIndexPkg &&
                                (() => {
                                  const sortedIndexVersions =
                                    sortPackageVersionsNewestFirst(repoIndexVersions);
                                  return renderRepoPackageCard({
                                    pkg: repoIndexPkg,
                                    allVersions: sortedIndexVersions,
                                    displayedVersions: sortedIndexVersions,
                                    q: '',
                                    allowDelete: false,
                                    allowInspect: false,
                                    showVersionCount: false,
                                    isIndexCard: true,
                                    displayTitleOverride: getRepoIndexDisplayTitle(
                                      selectedRepo.name
                                    ),
                                    headerMetaNote: `(Keeps latest ${REPO_INDEX_KEEP_VERSIONS} timestamped checkpoints)`,
                                  });
                                })()}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </>
            )}
          </main>
        </>
      )}

      {/* Modals */}
      {(confirmDeletePkg || confirmDeleteVersion) && (() => {
        const isPackageDelete = Boolean(confirmDeletePkg);
        const pkgName = confirmDeletePkg
          ? confirmDeletePkg.name
          : confirmDeleteVersion!.pkg.name;
        const info = confirmDeleteVersion
          ? getVersionReferenceInfo(confirmDeleteVersion.version)
          : null;
        const siblingCount = confirmDeleteVersion
          ? (packageVersionsMap[pkgName.toLowerCase()] || []).length
          : 0;
        const closeDeleteModal = () => {
          setConfirmDeletePkg(null);
          setConfirmDeleteVersion(null);
        };
        const handleConfirm = () => {
          if (confirmDeletePkg) {
            handleDeletePackageConfirmed(confirmDeletePkg);
          } else if (confirmDeleteVersion) {
            handleDeleteVersionConfirmed(confirmDeleteVersion);
          }
        };

        return createPortal(
          <div
            className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={closeDeleteModal}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-md overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-150"
            >
              <div className="flex items-center justify-between p-5 border-b border-[#30363d] bg-[#0d1117]">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Trash2 className="w-4 h-4 icon-packages" />
                  {isPackageDelete ? 'Remove Package' : 'Remove Image Version'}
                </h4>
                <button
                  type="button"
                  onClick={closeDeleteModal}
                  aria-label="Close confirmation dialog"
                  className="modal-close-btn p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="p-3.5 rounded-md theme-error-banner text-xs leading-relaxed break-words">
                  {isPackageDelete ? (
                    <>
                      Are you sure you want to permanently remove the entire package{' '}
                      <strong className="font-mono break-words">{pkgName}</strong> and all of its versions from GitHub Packages?
                    </>
                  ) : (
                    <>
                      <div>Are you sure you want to permanently remove:</div>
                      <div>
                        <strong className="font-mono break-words">
                          {pkgName}
                          {info?.pullSuffix}
                        </strong>
                      </div>
                      {siblingCount <= 1 && (
                        <span className="block mt-1.5">
                          Since this is the only version remaining, this will permanently delete package{' '}
                          <strong className="font-mono break-words">{pkgName}</strong> from GitHub Packages.
                        </span>
                      )}
                    </>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeDeleteModal}
                    className="btn-modal-action px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirm}
                    className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    Confirm Remove
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {extractConflict &&
        createPortal(
          <div
            className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={() => setExtractConflict(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-md overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-150"
            >
              <div className="flex items-center justify-between p-5 border-b border-[#30363d] bg-[#0d1117]">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Folder className="w-4 h-4 icon-packages" />
                  Folder Already Exists
                </h4>
                <button
                  type="button"
                  onClick={() => setExtractConflict(null)}
                  aria-label="Close folder conflict dialog"
                  className="modal-close-btn p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="p-3.5 rounded-md theme-warning-banner text-xs leading-relaxed space-y-1">
                  <div>
                    A folder named{' '}
                    <strong className="font-mono break-all">
                      {extractConflict.folderName}
                    </strong>{' '}
                    already exists inside:
                  </div>
                  <div className="font-mono break-all">
                    {extractConflict.parentDir}
                  </div>
                </div>

                <p className="text-xs text-gray-300 leading-relaxed">
                  How would you like to extract{' '}
                  <strong className="font-mono break-all">
                    {extractConflict.displayLabel}
                  </strong>
                  ?
                </p>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setExtractConflict(null)}
                    className="btn-modal-action px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const pending = extractConflict;
                      setExtractConflict(null);
                      void runDesktopDownloadAndExtract({
                        pkg: pending.pkg,
                        version: pending.version,
                        vKey: pending.vKey,
                        displayLabel: pending.displayLabel,
                        details: pending.details,
                        parentDir: pending.parentDir,
                        folderName: pending.folderName,
                        replaceExisting: true,
                      });
                    }}
                    className="btn-modal-action px-3.5 py-1.5 rounded-md text-xs font-semibold hover:text-red-400 transition cursor-pointer"
                  >
                    Replace Existing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const pending = extractConflict;
                      setExtractConflict(null);
                      void runDesktopDownloadAndExtract({
                        pkg: pending.pkg,
                        version: pending.version,
                        vKey: pending.vKey,
                        displayLabel: pending.displayLabel,
                        details: pending.details,
                        parentDir: pending.parentDir,
                        folderName: pending.suggestedName,
                        replaceExisting: false,
                      });
                    }}
                    className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    Save as &quot;{extractConflict.suggestedName}&quot;
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {selectedRepo && (
        <UploadVersionModal
          isOpen={showUploadVersionModal}
          onClose={() => {
            if (!uploadProgress) {
              handleCancelInspect();
              setShowUploadVersionModal(false);
            }
          }}
          repo={selectedRepo}
          packageName={fileNamingValidation.ociPackageName}
          rawImageName={fileNamingValidation.effectiveRawName}
          clockFormat={settings.clockFormat}
          dateFormat={settings.dateFormat}
          canDeletePackages={
            oauthScopes === null || oauthScopes.includes('delete:packages')
          }
          lookupLoading={modalLookupLoading}
          lookupError={modalLookupError}
          livePackageItem={modalLivePkg}
          existingVersions={modalExistingVersions}
          onRetryLookup={() =>
            runLivePackageCheckForModal(fileNamingValidation.ociPackageName)
          }
          inspectedByKey={inspectedByKey}
          indexingKeys={indexingKeys}
          inspectingKey={inspectingKey}
          inspectProgress={inspectProgress}
          onLoadVersionFiles={handleLoadVersionFiles}
          onCancelInspect={handleCancelInspect}
          isUploading={!!uploadProgress}
          uploadProgress={uploadProgress}
          uploadError={uploadError}
          onConfirmUpload={handleExecuteVersionedUpload}
          onCancelUpload={handleCancelUpload}
        />
      )}

      {selectedRepo && (
        <SyncFolderReviewModal
          isOpen={showSyncReviewModal}
          onClose={() => {
            if (!isSyncingFolder) {
              handleCancelInspect();
              setShowSyncReviewModal(false);
            }
          }}
          repo={selectedRepo}
          selectedItems={syncReviewSelectedItems}
          clockFormat={settings.clockFormat}
          dateFormat={settings.dateFormat}
          canDeletePackages={
            oauthScopes === null || oauthScopes.includes('delete:packages')
          }
          lookupLoading={syncLookupLoading}
          lookupDoneCount={syncLookupDoneCount}
          lookupTotalCount={syncLookupTotalCount}
          lookupError={syncLookupError}
          liveStatesByIndex={syncLiveStatesByIndex}
          onRetryLookup={() => runLiveLookupForSyncModal(syncReviewSelectedItems)}
          inspectedByKey={inspectedByKey}
          indexingKeys={indexingKeys}
          inspectingKey={inspectingKey}
          inspectProgress={inspectProgress}
          onLoadVersionFiles={handleLoadVersionFiles}
          onCancelInspect={handleCancelInspect}
          isSyncing={isSyncingFolder}
          syncOverallProgress={syncOverallProgress}
          syncModalError={syncModalError}
          onConfirmSync={handleExecuteBatchSync}
          onCancelSync={handleCancelSync}
        />
      )}

      <SettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        settings={settings}
        setSettings={setSettings}
        isDarkMode={isDarkMode}
        setIsDarkMode={setIsDarkMode}
        isSignedIn={Boolean(user)}
        isDesktopEnv={isDesktopEnv}
        repos={repos}
        selectedRepo={selectedRepo}
        onSelectRepo={(repo) => {
          setSelectedRepo(repo);
          if (isUnlinkedPackagesRepo(repo)) {
            setActiveTab('packages');
          }
        }}
        reposLoading={reposLoading}
        onRefreshRepos={() => {
          if (authToken) {
            void handleSignInWithToken(authToken, { source: 'restore' });
          }
        }}
        unlinkedPackagesCount={unlinkedPackagesCount}
        unlinkedRepoOption={unlinkedRepoOption}
        repoPackageCounts={repoPackageCounts}
      />

      <HelpModal
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
      />

      <AboutModal
        isOpen={showAboutModal}
        onClose={() => setShowAboutModal(false)}
      />

      <UpdateModal
        isOpen={showUpdateModal}
        onClose={handleCloseUpdateModal}
        updateStatus={updateStatus}
        updateData={updateData}
        onRetryCheck={handleCheckForUpdates}
      />

      {visibleCloseBlockedMode &&
        createPortal(
          <div
            className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={() => setCloseBlockedMode(null)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="close-blocked-title"
              onClick={(e) => e.stopPropagation()}
              className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-md overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-150"
            >
              <div className="flex items-center justify-between p-5 border-b border-[#30363d] bg-[#0d1117]">
                <h4
                  id="close-blocked-title"
                  className="text-sm font-bold text-white flex items-center gap-2"
                >
                  {visibleCloseBlockedMode === 'upload' && (
                    <>
                      <Upload className="w-4 h-4 icon-upload" />
                      Upload in Progress
                    </>
                  )}
                  {visibleCloseBlockedMode === 'sync' && (
                    <>
                      <FolderSync className="w-4 h-4 icon-sync" />
                      Folder Sync in Progress
                    </>
                  )}
                  {visibleCloseBlockedMode === 'index' && (
                    <>
                      <Layers className="w-4 h-4 icon-packages" />
                      Repository Index Syncing
                    </>
                  )}
                </h4>
                <button
                  type="button"
                  onClick={() => setCloseBlockedMode(null)}
                  aria-label="Dismiss close warning"
                  className="modal-close-btn p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <div className="p-3.5 rounded-md theme-warning-banner text-xs leading-relaxed flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {visibleCloseBlockedMode === 'upload' &&
                      'A package upload is currently in progress. Please cancel the active upload or wait for it to finish before closing GHCR Manager.'}
                    {visibleCloseBlockedMode === 'sync' &&
                      'A folder sync is currently in progress. Please cancel the active folder sync or wait for it to finish before closing GHCR Manager.'}
                    {visibleCloseBlockedMode === 'index' &&
                      'The repository file index is currently syncing with GitHub. Please wait a few seconds for it to finish before closing GHCR Manager.'}
                  </span>
                </div>

                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setCloseBlockedMode(null)}
                    className="px-4 py-1.5 rounded-md bg-blue-600 text-xs font-semibold text-white cursor-pointer"
                  >
                    OK
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
