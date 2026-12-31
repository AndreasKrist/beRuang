import React, { useState } from 'react';
import { ExternalLink, Eye, EyeOff, Link2, Play } from 'lucide-react';
import { parseSocialEmbed, safeExternalThumbUrl } from '../utils/linkPreview';
import { SiteLabel } from './SiteLabel';
import { safeHttpUrl } from '../utils/safeUrl';
import { useT, type TranslationKey } from '../i18n/translations';

interface LinkPreviewCardProps {
  url: string;
  title?: string;
  author?: string;
  thumbnailUrl?: string;
  /** Compact mode for Capture screen or Canvas cards. */
  compact?: boolean;
  /** On a card that already has the title: only the picture and the site. */
  bare?: boolean;
  /** Allow toggling the official iframe embed (Instagram/YouTube/TikTok). */
  allowEmbed?: boolean;
}

/**
 * Rich visual preview for shared social links & websites:
 * - Shows thumbnail immediately (YouTube instant thumb, TikTok/website OG thumb, or saved thumb).
 * - For Instagram Reels/Posts, YouTube, and TikTok, lets the user tap "Show embed preview"
 *   to view the official embedded card/player without loading third-party frames upfront.
 */
const KIND_KEYS: Record<string, TranslationKey> = {
  'X post': 'preview.xPost', 'Instagram post': 'preview.igPost', 'Instagram Reel': 'preview.igReel', 'YouTube Short': 'preview.ytShort', 'YouTube video': 'preview.ytVideo',
};

export const LinkPreviewCard: React.FC<LinkPreviewCardProps> = ({
  url,
  title,
  author,
  thumbnailUrl,
  compact = false,
  bare = false,
  allowEmbed = true,
}) => {
  const tr = useT();
  const [imgBroken, setImgBroken] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);

  const href = safeHttpUrl(url);
  const parsed = parseSocialEmbed(url);
  if (!href || !parsed) return null;

  const resolvedThumb =
    !imgBroken
      ? safeExternalThumbUrl(thumbnailUrl) ?? safeExternalThumbUrl(parsed.instantThumbnailUrl)
      : null;

  const canEmbed = Boolean(allowEmbed && parsed.embedUrl);
  const localizedPlatformLabel =
    KIND_KEYS[parsed.label] ? tr(KIND_KEYS[parsed.label]) : parsed.label;
  const rawTitle = title?.trim() || '';
  const displayTitle =
    !rawTitle || rawTitle.toLowerCase() === 'x post' ? localizedPlatformLabel : rawTitle;
  const subline = author?.trim()
    ? `${localizedPlatformLabel} · ${author.trim()}`
    : displayTitle !== localizedPlatformLabel
      ? localizedPlatformLabel
      : href.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60);

  return (
    <div className={`link-preview-card link-preview-card--${parsed.platform} ${compact ? 'is-compact' : ''}`}>
      {resolvedThumb && !embedOpen && (
        <div className="link-preview-card__media">
          <img
            src={resolvedThumb}
            alt={displayTitle}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgBroken(true)}
          />
          {canEmbed && (
            <button
              type="button"
              className="link-preview-card__play"
              aria-label={tr('aria.previewLink', { name: localizedPlatformLabel })}
              onClick={(e) => {
                e.stopPropagation();
                setEmbedOpen(true);
              }}
            >
              <Play size={16} fill="currentColor" />
            </button>
          )}
        </div>
      )}

      {embedOpen && parsed.embedUrl && (
        <div className={`link-preview-card__embed is-${parsed.aspect}`}>
          <iframe
            src={parsed.embedUrl}
            title={displayTitle}
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}

      <div className="link-preview-card__body">
        <div className="link-preview-card__meta">
          {bare ? <SiteLabel url={href} /> : <>
          <span className="link-preview-card__badge">
            <Link2 size={11} />
            {localizedPlatformLabel}
          </span>
          <strong className="link-preview-card__title">{displayTitle}</strong>
          <span className="link-preview-card__sub">{subline}</span>
          </>}
        </div>

        <div className="link-preview-card__actions">
          {canEmbed && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={(e) => {
                e.stopPropagation();
                setEmbedOpen((v) => !v);
              }}
            >
              {embedOpen ? <EyeOff size={13} /> : <Eye size={13} />}
              <span>
                {embedOpen
                  ? tr('preview.hide')
                  : parsed.platform === 'instagram'
                    ? tr('preview.previewPost')
                    : tr('preview.play')}
              </span>
            </button>
          )}
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn--ghost btn--sm"
            onClick={(e) => e.stopPropagation()}
          >
            <ExternalLink size={13} />
            <span>{tr('preview.open')}</span>
          </a>
        </div>
      </div>
    </div>
  );
};
