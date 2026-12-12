import React, { useEffect, useState } from 'react';
import {
  X,
  ExternalLink,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  RotateCw,
} from 'lucide-react';
import pkg from '../../package.json';
import type {
  ReleaseNotesItem,
  UpdateCheckResult,
  UpdateCheckStatus,
} from '../lib/updater';

interface UpdateModalProps {
  isOpen: boolean;
  onClose: () => void;
  updateStatus: UpdateCheckStatus;
  updateData: UpdateCheckResult | null;
  onRetryCheck?: () => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  let i = 0;
  let keyIdx = 0;

  while (i < text.length) {
    if (text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end !== -1) {
        parts.push(
          <strong key={`b-${keyIdx++}`} className="font-semibold update-release-notes-strong">
            {text.slice(i + 2, end)}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        parts.push(
          <code
            key={`c-${keyIdx++}`}
            className="update-release-notes-code font-mono text-[11px] px-1 py-0.5 rounded"
          >
            {text.slice(i + 1, end)}
          </code>
        );
        i = end + 1;
        continue;
      }
    }

    const nextBold = text.indexOf('**', i + 1);
    const nextCode = text.indexOf('`', i + 1);
    let nextSpecial = text.length;
    if (nextBold !== -1) nextSpecial = Math.min(nextSpecial, nextBold);
    if (nextCode !== -1) nextSpecial = Math.min(nextSpecial, nextCode);

    parts.push(<React.Fragment key={`t-${keyIdx++}`}>{text.slice(i, nextSpecial)}</React.Fragment>);
    i = nextSpecial;
  }

  return parts;
}

const MarkdownReleaseNotes: React.FC<{ markdown: string }> = ({ markdown }) => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');

  return (
    <div className="space-y-1 text-left">
      {lines.map((rawLine, idx) => {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }
        if (trimmed === '---' || trimmed === '***') {
          return <hr key={idx} className="update-release-card-divider my-1.5 border-0 border-t" />;
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h4
              key={idx}
              className="update-release-notes-h3 text-xs font-bold pt-1 leading-snug"
            >
              {renderInlineMarkdown(trimmed.slice(4).trim())}
            </h4>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3
              key={idx}
              className="update-release-notes-h2 text-[13px] font-bold pt-1 leading-snug"
            >
              {renderInlineMarkdown(trimmed.slice(3).trim())}
            </h3>
          );
        }
        if (trimmed.startsWith('# ')) {
          return (
            <h3
              key={idx}
              className="update-release-notes-h2 text-[13px] font-bold pt-1 leading-snug"
            >
              {renderInlineMarkdown(trimmed.slice(2).trim())}
            </h3>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          const leadingSpaces = Math.max(0, rawLine.search(/\S/));
          const indentPx = Math.min(24, leadingSpaces * 6);
          const bulletContent = trimmed.slice(2).trim();
          return (
            <div
              key={idx}
              className="flex items-start gap-1.5 text-xs leading-relaxed"
              style={{ paddingLeft: `${indentPx}px` }}
            >
              <span className="update-release-notes-bullet shrink-0 select-none">•</span>
              <span className="update-release-notes-text flex-1 break-words">
                {renderInlineMarkdown(bulletContent)}
              </span>
            </div>
          );
        }
        return (
          <p key={idx} className="update-release-notes-text text-xs leading-relaxed break-words">
            {renderInlineMarkdown(trimmed)}
          </p>
        );
      })}
    </div>
  );
};

const ReleaseNotesItemCard: React.FC<{ item: ReleaseNotesItem }> = ({ item }) => {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [item.tag]);

  return (
    <div className="update-release-card rounded-lg border overflow-hidden text-left">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="update-release-card-header w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
      >
        <div className="min-w-0 flex-1">
          <div className="update-release-card-title text-xs font-semibold break-words">
            {item.title}
          </div>
          {item.publishedDateLabel && (
            <div className="update-release-card-date text-[11px] mt-0.5">
              {item.publishedDateLabel}
            </div>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="update-release-card-chevron w-4 h-4 shrink-0" />
        ) : (
          <ChevronDown className="update-release-card-chevron w-4 h-4 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="px-3 pb-3 pt-0.5">
          <div className="update-release-card-divider border-t mb-2" />
          <MarkdownReleaseNotes markdown={item.notesMarkdown} />
        </div>
      )}
    </div>
  );
};

const ReleaseNotesAccordionList: React.FC<{ releases: ReleaseNotesItem[] }> = ({
  releases,
}) => (
  <div className="w-full max-h-[34vh] overflow-y-auto overscroll-contain space-y-2 pr-0.5 text-left">
    {releases.map((item) => (
      <ReleaseNotesItemCard key={item.tag} item={item} />
    ))}
  </div>
);

export const UpdateModal: React.FC<UpdateModalProps> = ({
  isOpen,
  onClose,
  updateStatus,
  updateData,
  onRetryCheck,
}) => {
  const [showPastReleases, setShowPastReleases] = useState(false);

  useEffect(() => {
    setShowPastReleases(false);
  }, [isOpen, updateData, updateStatus]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const root = typeof document !== 'undefined' ? document.documentElement : null;
  const isSpecialTheme =
    root &&
    (root.classList.contains('theme-terminal-green') ||
      root.classList.contains('theme-terminal-red') ||
      root.classList.contains('theme-monochrome'));
  const isDefaultTheme = !isSpecialTheme;

  const currentVer = updateData?.currentVersion || pkg.version;
  const latestVer = updateData?.latestVersion || currentVer;
  const pastReleases = updateData?.pastReleases || [];
  const newerReleases = updateData?.newerReleases || [];

  const formattedDate = updateData?.publishedAt
    ? new Date(updateData.publishedAt).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-[#161b22] border border-[#30363d] rounded-xl max-w-md w-full max-h-[85vh] flex flex-col p-6 shadow-2xl relative animate-in zoom-in-95 duration-150 text-center overflow-y-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="modal-close-btn absolute right-4 top-4 p-1.5"
        >
          <X className="w-4 h-4" />
        </button>

        {updateStatus === 'checking' && (
          <div className="py-4">
            <Loader2 className="w-10 h-10 mx-auto mb-3 animate-spin update-modal-spinner" />
            <h2 className="text-lg font-bold text-white tracking-tight">
              Checking for Updates...
            </h2>
            <p className="text-xs text-gray-400 mt-2">
              Connecting to GitHub to verify the latest release.
            </p>
          </div>
        )}

        {updateStatus === 'up-to-date' && (
          <div className="py-2 flex flex-col items-center">
            <CheckCircle2 className="w-12 h-12 mx-auto mb-3 update-modal-success-icon" />
            <h2 className="text-lg font-bold text-white tracking-tight">
              You&apos;re Up to Date!
            </h2>
            <p className="text-xs text-gray-300 mt-2 leading-relaxed">
              GHCR Manager{' '}
              <span className="font-mono font-semibold update-modal-version-text">
                v{currentVer}
              </span>{' '}
              is currently the newest version installed.
            </p>

            {pastReleases.length > 0 && (
              <div className="w-full mt-4 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowPastReleases((prev) => !prev)}
                  aria-expanded={showPastReleases}
                  className="update-releases-toggle w-full px-3.5 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer"
                >
                  <span>View Past Releases ({pastReleases.length})</span>
                  {showPastReleases ? (
                    <ChevronUp className="update-release-card-chevron w-4 h-4 shrink-0" />
                  ) : (
                    <ChevronDown className="update-release-card-chevron w-4 h-4 shrink-0" />
                  )}
                </button>

                {showPastReleases && (
                  <ReleaseNotesAccordionList releases={pastReleases} />
                )}
              </div>
            )}

            <div className="mt-6 flex justify-center">
              <button
                type="button"
                onClick={onClose}
                className="btn-modal-action inline-flex items-center gap-2 px-5 py-2 rounded-md text-xs font-semibold shadow-sm transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}

        {updateStatus === 'error' && (
          <div className="py-2">
            <AlertCircle className="w-12 h-12 mx-auto mb-3 theme-modal-warning-icon" />
            <h2 className="text-lg font-bold text-white tracking-tight">
              Unable to Check for Updates
            </h2>
            <p className="text-xs text-gray-300 mt-2 leading-relaxed">
              Could not retrieve release details from GitHub. Please check your internet
              connection or try again later.
            </p>
            {updateData?.error && (
              <p className="text-[11px] font-mono text-gray-500 mt-3 break-words">
                {updateData.error}
              </p>
            )}
            <div className="mt-6 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="btn-modal-cancel px-5 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer"
              >
                Close
              </button>
              {onRetryCheck && (
                <button
                  type="button"
                  onClick={onRetryCheck}
                  className="btn-modal-action inline-flex items-center gap-1.5 px-5 py-2 rounded-md text-xs font-semibold shadow-sm transition-colors cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" /> Retry
                </button>
              )}
            </div>
          </div>
        )}

        {updateStatus === 'update-available' && (
          <div className="flex flex-col items-center">
            {/* App Logo (Matches Header & AboutModal SVG behavior across all 5 themes) */}
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 256 256"
              className={`w-14 h-14 mx-auto mb-3 shrink-0 ${!isDefaultTheme ? 'header-logo' : ''}`}
              fill="none"
              role="img"
              aria-label="GHCR Manager Logo"
            >
              <rect
                x="32"
                y="32"
                width="192"
                height="192"
                rx="22"
                fill={isDefaultTheme ? 'black' : 'none'}
                stroke={isDefaultTheme ? '#3b82f6' : 'currentColor'}
                strokeWidth="16"
              />
              <path
                d="M 128 68 L 184 100 L 184 156 L 128 188 L 72 156 L 72 100 Z M 72 100 L 128 132 L 184 100 M 128 132 L 128 188 M 100 84 L 156 116"
                stroke={isDefaultTheme ? '#3b82f6' : 'currentColor'}
                strokeWidth="14"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </svg>

            <h2 className="text-lg font-bold text-white tracking-tight">
              New Version Available!
            </h2>

            <div className="update-version-pill inline-flex items-center gap-2 px-3.5 py-1 rounded-full text-xs font-mono mt-2 shadow-sm">
              <span className="update-version-old">v{currentVer}</span>
              <span className="update-version-arrow font-sans">→</span>
              <span className="font-bold update-version-new">v{latestVer}</span>
            </div>

            {updateData?.releaseName && (
              <p className="text-xs font-semibold text-gray-200 mt-3">
                {updateData.releaseName}
              </p>
            )}

            {formattedDate && (
              <p className="text-[11px] text-gray-400 mt-1">Released {formattedDate}</p>
            )}

            {newerReleases.length > 0 && (
              <div className="w-full mt-4">
                <ReleaseNotesAccordionList releases={newerReleases} />
              </div>
            )}

            {/* Action buttons matching View on GitHub styling */}
            <div className="mt-6 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="btn-modal-cancel px-4 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer"
              >
                Later
              </button>
              <a
                href={
                  updateData?.releaseUrl ||
                  `https://github.com/nitaidor/GHCR-Manager/releases/tag/v${latestVer}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="btn-modal-action inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold shadow-sm transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4" /> Update to v{latestVer}{' '}
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default UpdateModal;
