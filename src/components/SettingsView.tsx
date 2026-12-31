import type { OpenItem } from './ClaudeChanges';
import { ClaudeSettingsCard } from './ClaudeSettingsCard';
import { MorningMailCard } from './MorningMailCard';
import { AccountSecurity } from './AccountSecurity';
import { ConfirmDialog } from './ConfirmDialog';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  ExternalLink,
  Globe,
  HardDrive,
  LogOut,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useMutation, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { useWorkspace } from '../store/WorkspaceContext';
import { useLanguage, useT, type Language } from '../i18n/translations';
import { useTheme, type ThemeMode } from '../utils/theme';
import {
  BEAR_ACCESSORIES,
  BEAR_FURS,
  useBearStyle,
  type BearFurId,
} from '../utils/bearStyle';
import { BearAvatar } from './BearMascot';
import {
  getSavedImageQuality,
  setSavedImageQuality,
  type ImageQualityPreset,
} from '../utils/imageCompress';
import { formatBytes, formatFileSize, formatPlanDisplayName, formatResetTime, formatSavings, formatStorageCap, keptOriginal, usageRatio } from '../utils/planLimits';
import { friendlyError } from '../utils/friendlyError';
import { mutateConvexOverHttp, queryConvexOverHttp } from '../utils/convexHttpFallback';
import { dayKey } from '../utils/dueDates';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import type { RecallStateData } from './RecallCard';
import type { ShowToast } from '../types/workspace';

interface UserFileRow {
  id: string;
  storageId: string;
  sizeBytes: number;
  originalSizeBytes: number | null;
  fileName: string;
  contentType: string;
  kind?: 'image' | 'font';
  createdAt: number;
  url: string | null;
}

const qListUserFiles = makeFunctionReference<'query'>('workspace:listUserFiles');
const mDeleteUserFile = makeFunctionReference<'mutation'>('workspace:deleteUserFile');
const qGetAiRecapState = makeFunctionReference<'query'>('aiRecap:getAiRecapState');
const qGetUserAiUsage = makeFunctionReference<'query'>('aiRecap:getUserAiUsage');
const mSetUserAiRecapEnabled = makeFunctionReference<'mutation'>('aiRecap:setUserAiRecapEnabled');
const mSetFeatureAiEnabled = makeFunctionReference<'mutation'>('aiRecap:setFeatureAiEnabled');
const qGetRecallState = makeFunctionReference<'query'>('recall:getRecallState');
const mSetRecallEnabled = makeFunctionReference<'mutation'>('recall:setRecallEnabled');

/** Recall on/off. Recall counts as on only while Bear AI is on too. */
const RecallSettingsRow: React.FC<{ sessionToken: string; bearAiOn: boolean; onToast: ShowToast }> = ({
  sessionToken,
  bearAiOn,
  onToast,
}) => {
  const tr = useT();
  const { data, refetch } = useResilientQuery<RecallStateData>(qGetRecallState, 'recall:getRecallState', {
    sessionToken,
    today: dayKey(),
  });
  const setEnabled = useResilientMutation(mSetRecallEnabled, 'recall:setRecallEnabled');
  const [busy, setBusy] = useState(false);
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const userWants = optimistic ?? data?.enabled ?? true;
  const effectiveOn = bearAiOn && userWants;

  const toggle = async () => {
    const next = !userWants;
    setBusy(true);
    setOptimistic(next);
    try {
      await setEnabled({ sessionToken, enabled: next });
      await refetch();
      onToast(next ? tr('recall.turnedOn') : tr('recall.turnedOff'));
    } catch (err) {
      setOptimistic(null);
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-toggle-row">
      <div className="settings-toggle-copy">
        <strong>{tr('recall.settingsTitle')}</strong>
        <span>{tr('recall.settingsDesc')}</span>
        {!bearAiOn && <em className="settings-ai-off-note">{tr('recall.settingsNeedsAi')}</em>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={effectiveOn}
        aria-label={tr('recall.switchAria')}
        disabled={busy || !bearAiOn || !data}
        className={`ai-switch-btn ${effectiveOn ? 'is-on' : ''}`}
        onClick={() => void toggle()}
      >
        <span>{effectiveOn ? tr('switch.on') : tr('switch.off')}</span>
      </button>
    </div>
  );
};

const AiRecapSettingsPanel: React.FC<{
  sessionToken: string;
  isAdmin: boolean;
  onToast: ShowToast;
}> = ({ sessionToken, isAdmin, onToast }) => {
  const [lang] = useLanguage();
  const tr = useT();
  const { connectionHealth } = useWorkspace();
  const liveData = useQuery(qGetAiRecapState, sessionToken ? { sessionToken } : 'skip') as
    | {
        globalEnabled: boolean;
        features?: { recap: boolean; find: boolean; chat: boolean; recall?: boolean };
        userEnabled: boolean;
      }
    | undefined;
  const [httpData, setHttpData] = useState<typeof liveData>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (liveData !== undefined) {
      setHttpData(undefined);
      setLoadFailed(false);
      return;
    }
    if (!sessionToken) return;
    let cancelled = false;
    const delay = connectionHealth !== 'live' ? 50 : 2500;
    const timer = window.setTimeout(async () => {
      const res = await queryConvexOverHttp<NonNullable<typeof liveData>>(
        'aiRecap:getAiRecapState',
        { sessionToken }
      );
      if (cancelled) return;
      if (res.ok && res.value) {
        setHttpData(res.value);
        setLoadFailed(false);
      } else {
        setLoadFailed(true);
      }
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [liveData, sessionToken, connectionHealth]);

  const data = liveData ?? httpData;
  const { data: aiUsage } = useResilientQuery<{
    monthKey: string;
    monthlyResetAt: number;
    planName: string;
    planSlug?: string;
    messages: { used: number; limit: number | null; bonus: number; remaining: number | null };
    dailyChanges: { used: number; limit: number | null; remaining: number | null; resetAt: number | null };
    recaps: { used: number; limit: number | null; remaining: number | null };
    globalBusy: boolean;
  } | null>(
    qGetUserAiUsage,
    'aiRecap:getUserAiUsage',
    sessionToken ? { sessionToken } : 'skip'
  );
  const setUserMut = useMutation(mSetUserAiRecapEnabled);
  const setFeatureMut = useMutation(mSetFeatureAiEnabled);
  const [busy, setBusy] = useState(false);

  if (!data) {
    return (
      <div className="settings-card">
        <h2 className="settings-card__title">
          <Sparkles size={16} />
          <span>{lang === 'id' ? 'AI Beruang (Opsional)' : 'Bear AI (Optional)'}</span>
        </h2>
        <p className="muted-hint" style={{ margin: 0 }}>
          {loadFailed
            ? lang === 'id'
              ? 'Sedang menyambung ulang untuk memuat pengaturan AI…'
              : 'Reconnecting to load Bear AI settings…'
            : lang === 'id'
              ? 'Memuat pengaturan AI…'
              : 'Loading Bear AI settings…'}
        </p>
      </div>
    );
  }
  const features = { recall: true, ...(data.features ?? { recap: true, find: true, chat: true }) };

  const toggleUser = async () => {
    setBusy(true);
    try {
      const next = !data.userEnabled;
      if (liveData === undefined) {
        const res = await mutateConvexOverHttp('aiRecap:setUserAiRecapEnabled', {
          sessionToken,
          enabled: next,
        });
        if (!res.ok) throw new Error(res.error || 'Could not update setting');
        setHttpData((prev) => (prev ? { ...prev, userEnabled: next } : prev));
      } else {
        await setUserMut({ sessionToken, enabled: next });
      }
      onToast(next ? tr('settings.aiTurnedOn') : tr('settings.aiTurnedOff'));
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleFeature = async (
    feature: 'master' | 'recap' | 'find' | 'chat' | 'recall',
    next: boolean,
    label: string
  ) => {
    setBusy(true);
    try {
      if (liveData === undefined) {
        const res = await mutateConvexOverHttp('aiRecap:setFeatureAiEnabled', {
          sessionToken,
          feature,
          enabled: next,
        });
        if (!res.ok) throw new Error(res.error || 'Could not update setting');
        setHttpData((prev) => {
          if (!prev) return prev;
          if (feature === 'master') return { ...prev, globalEnabled: next };
          return {
            ...prev,
            features: { ...(prev.features ?? { recap: true, find: true, chat: true }), [feature]: next },
          };
        });
      } else {
        await setFeatureMut({ sessionToken, feature, enabled: next });
      }
      onToast(`${label}: ${next ? tr('switch.on') : tr('switch.off')}`);
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-card">
      <h2 className="settings-card__title">
        <Sparkles size={16} />
        <span>{lang === 'id' ? 'AI Beruang (Opsional)' : 'Bear AI (Optional)'}</span>
      </h2>

      <div className="settings-toggle-row">
        <div className="settings-toggle-copy">
          <strong>
            {lang === 'id'
              ? 'Aktifkan fitur AI (Ringkasan, Cari, & Tanya Beruang)'
              : 'Turn on AI features (Recap, Find, & Ask Bear)'}
          </strong>
          <span>
            {lang === 'id'
              ? 'Google Gemini memproses permintaanmu dan teks dari catatan atau kartu pribadimu. Foto dan catatan teman tidak dikirim. Tinjau dan konfirmasi setiap perubahan di obrolan.'
              : 'Google Gemini processes your requests and text from your own notes and private Board cards. Photos and friends’ notes stay out. Review and confirm each change in chat.'}
          </span>
          {!data.globalEnabled && (
            <em className="settings-ai-off-note">
              {lang === 'id'
                ? 'Saat ini fitur AI sedang dimatikan secara global oleh pemilik studio.'
                : 'AI features are currently turned off globally by the studio owner.'}
            </em>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={data.userEnabled}
          aria-label={lang === 'id' ? 'Aktifkan AI Beruang' : 'Bear AI'}
          disabled={busy}
          className={`ai-switch-btn ${data.userEnabled ? 'is-on' : ''}`}
          onClick={() => void toggleUser()}
        >
          <span>{data.userEnabled ? tr('switch.on') : tr('switch.off')}</span>
        </button>
      </div>

      <RecallSettingsRow sessionToken={sessionToken} bearAiOn={data.userEnabled} onToast={onToast} />

      {aiUsage && (
        <div className="settings-ai-usage">
          <div className="settings-storage-meter">
            <div className="settings-storage-meter__head">
              <strong>
                {(() => {
                  const displayPlan = formatPlanDisplayName(
                    { slug: aiUsage.planSlug, name: aiUsage.planName },
                    lang
                  );
                  return lang === 'id'
                    ? `Pesan AI Beruang (${displayPlan})`
                    : `Bear AI messages (${displayPlan})`;
                })()}
              </strong>
              <span>
                {aiUsage.messages.limit === null
                  ? lang === 'id'
                    ? `${aiUsage.messages.used} terpakai · Tanpa batas`
                    : `${aiUsage.messages.used} used · Unlimited`
                  : lang === 'id'
                    ? `${aiUsage.messages.used} / ${aiUsage.messages.limit} (sisa ${aiUsage.messages.remaining})`
                    : `${aiUsage.messages.used} / ${aiUsage.messages.limit} (${aiUsage.messages.remaining} left)`}
              </span>
            </div>
            {aiUsage.messages.limit !== null && (
              <div
                className="settings-storage-bar"
                role="progressbar"
                aria-label={lang === 'id' ? 'Pesan AI yang sudah dipakai' : 'AI messages used'}
                aria-valuenow={Math.round(usageRatio(aiUsage.messages.used, aiUsage.messages.limit) * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="settings-storage-bar__fill"
                  style={{
                    width: `${Math.min(100, Math.round(usageRatio(aiUsage.messages.used, aiUsage.messages.limit) * 100))}%`,
                  }}
                />
              </div>
            )}
            <p className="muted-hint" style={{ margin: '4px 0 0', fontSize: '0.78rem' }}>
              {lang === 'id'
                ? `Reset ${formatResetTime(aiUsage.monthlyResetAt, lang)}`
                : `Resets ${formatResetTime(aiUsage.monthlyResetAt, lang)}`}
              {aiUsage.messages.bonus > 0
                ? lang === 'id'
                  ? ` · termasuk +${aiUsage.messages.bonus} bonus bulan ini`
                  : ` · includes +${aiUsage.messages.bonus} bonus this month`
                : ''}
              {aiUsage.dailyChanges.limit !== null
                ? lang === 'id'
                  ? ` · Perubahan hari ini: ${aiUsage.dailyChanges.used}/${aiUsage.dailyChanges.limit}`
                  : ` · Today’s changes: ${aiUsage.dailyChanges.used}/${aiUsage.dailyChanges.limit}`
                : ''}
              {aiUsage.recaps.limit !== null
                ? lang === 'id'
                  ? ` · Ringkasan: ${aiUsage.recaps.used}/${aiUsage.recaps.limit}`
                  : ` · Recaps: ${aiUsage.recaps.used}/${aiUsage.recaps.limit}`
                : ''}
            </p>
            {aiUsage.globalBusy && (
              <em className="settings-ai-off-note">
                {lang === 'id'
                  ? 'Kapasitas AI bersama sedang penuh sementara — bukan batas pribadimu.'
                  : 'Shared studio AI capacity is currently full — this is not your personal limit.'}
              </em>
            )}
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="settings-admin-ai-group">
          {(
            [
              {
                key: 'master' as const,
                title: tr('settings.adminAi'),
                desc: tr('settings.adminAiHint'),
                on: data.globalEnabled,
              },
              {
                key: 'recap' as const,
                title: tr('settings.adminRecap'),
                desc: tr('settings.adminRecapHint'),
                on: features.recap,
              },
              {
                key: 'find' as const,
                title: tr('settings.adminFind'),
                desc: tr('settings.adminFindHint'),
                on: features.find,
              },
              {
                key: 'chat' as const,
                title: tr('settings.adminChat'),
                desc: tr('settings.adminChatHint'),
                on: features.chat,
              },
              {
                key: 'recall' as const,
                title: tr('settings.adminRecall'),
                desc: tr('settings.adminRecallHint'),
                on: features.recall,
              },
            ] as const
          ).map((item) => (
            <div key={item.key} className="settings-toggle-row settings-toggle-row--admin">
              <div className="settings-toggle-copy">
                <strong>{item.title}</strong>
                <span>{item.desc}</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={item.on}
                aria-label={item.title}
                disabled={busy}
                className={`ai-switch-btn ${item.on ? 'is-on' : ''}`}
                onClick={() => void toggleFeature(item.key, !item.on, item.title)}
              >
                <span>{item.on ? tr('switch.on') : tr('switch.off')}</span>
              </button>
            </div>
          ))}
          <p className="muted-hint" style={{ margin: '6px 0 0' }}>
            {tr('settings.adminUsageHint')} <strong>{tr('settings.adminUsagePlace')}</strong>.
          </p>
        </div>
      )}
    </div>
  );
};

interface SettingsViewProps {
  onClose: () => void;
  onRequestRestore: (file: File) => void;
  restoring: boolean;
  onToast: ShowToast;
  /** Something Claude changed. */
  onOpenItem: OpenItem;
  /** Opened for the part about Claude. */
  toClaude?: boolean;
  onClaudeShown?: () => void;
}

function friendlyImageLabel(
  row: UserFileRow,
  titleByStorageId: Map<string, string>,
  photoFallback: string
): string {
  const linked = titleByStorageId.get(row.storageId);
  if (linked) return linked;
  const raw = (row.fileName || '').trim();
  // Hide raw auto-generated upload hashes like "upload-444039645299bc2e.png"
  if (!raw || /^(upload|img|image|photo|screenshot)[-_]?[0-9a-f]{8,}\.[a-z0-9]+$/i.test(raw)) {
    return photoFallback;
  }
  return raw.replace(/\.[a-z0-9]{2,5}$/i, '') || photoFallback;
}

/** How many pictures show before someone asks for the rest. */
const FEW = 5;
const isFont = (row: UserFileRow) => row.kind === 'font' || row.contentType.startsWith('font/');

const ConvexImagesManager: React.FC<{
  sessionToken: string;
  onToast: ShowToast;
}> = ({ sessionToken, onToast }) => {
  const tr = useT();
  const { state, connectionHealth } = useWorkspace();
  const liveFiles = useQuery(qListUserFiles, sessionToken ? { sessionToken } : 'skip') as UserFileRow[] | undefined;
  const [httpFiles, setHttpFiles] = useState<UserFileRow[] | undefined>(undefined);
  const deleteFileMut = useMutation(mDeleteUserFile);
  const [pendingImage, setPendingImage] = useState<UserFileRow | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [lang] = useLanguage();

  useEffect(() => {
    if (liveFiles !== undefined) {
      setHttpFiles(undefined);
      return;
    }
    if (!sessionToken) return;
    let cancelled = false;
    const delay = connectionHealth !== 'live' ? 50 : 2500;
    const timer = window.setTimeout(async () => {
      const res = await queryConvexOverHttp<UserFileRow[]>('workspace:listUserFiles', { sessionToken });
      if (!cancelled && res.ok && Array.isArray(res.value)) {
        setHttpFiles(res.value);
      }
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [liveFiles, sessionToken, connectionHealth]);

  const allFiles = liveFiles ?? httpFiles;
  const files = useMemo(() => allFiles?.filter((f) => !isFont(f)), [allFiles]);
  const biggest = useMemo(() => [...(files ?? [])].sort((a, b) => b.sizeBytes - a.sizeBytes), [files]);
  const fonts = useMemo(() => allFiles?.filter(isFont) ?? [], [allFiles]);
  const nameOf = (row: UserFileRow) =>
    isFont(row)
      ? row.fileName.replace(/\.(woff2|ttf|otf)$/i, '') || tr('restore.kind.font')
      : friendlyImageLabel(row, titleByStorageId, `${tr('board.photoTitle')} · ${new Date(row.createdAt).toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`);

  const titleByStorageId = useMemo(() => {
    const map = new Map<string, string>();
    for (const ci of state.canvasItems) {
      if (ci.storageId && ci.title?.trim()) {
        map.set(ci.storageId, ci.title.trim());
      }
    }
    for (const th of state.thoughts ?? []) {
      for (const att of th.attachments ?? []) {
        if (att.storageId && (att.caption?.trim() || th.title?.trim())) {
          map.set(att.storageId, (att.caption || th.title || '').trim());
        }
      }
    }
    return map;
  }, [state.canvasItems, state.thoughts]);

  const compressionStats = useMemo(() => {
    if (!files || files.length === 0) return null;
    let totalBefore = 0;
    let totalAfter = 0;
    let anyCompressed = false;
    for (const f of files) {
      const before = f.originalSizeBytes && f.originalSizeBytes > 0 ? f.originalSizeBytes : f.sizeBytes;
      totalBefore += before;
      totalAfter += f.sizeBytes;
      if (f.originalSizeBytes && f.originalSizeBytes > f.sizeBytes) {
        anyCompressed = true;
      }
    }
    return { count: files.length, totalBefore, totalAfter, anyCompressed, allKept: files.every(keptOriginal) };
  }, [files]);

  const handleDelete = async (row: UserFileRow) => {
    setDeletingId(row.storageId);
    try {
      if (liveFiles === undefined) {
        const res = await mutateConvexOverHttp('workspace:deleteUserFile', {
          sessionToken,
          storageId: row.storageId,
        });
        if (!res.ok) throw new Error(res.error);
        setHttpFiles((prev) => prev?.filter((f) => f.storageId !== row.storageId));
      } else {
        await deleteFileMut({ sessionToken, storageId: row.storageId });
      }
      onToast(tr(isFont(row) ? 'settings.fontDeleted' : 'settings.imageDeleted'));
    } catch (err) {
      onToast(friendlyError(err, tr(isFont(row) ? 'settings.fontDeleteFailed' : 'settings.imageDeleteFailed')));
    } finally {
      setDeletingId(null);
    }
  };

  if (!files) {
    return (
      <div className="settings-images-wrap">
        <h3 className="settings-subheading">{tr('settings.yourImages')}</h3>
        <p className="muted-hint">{tr('common.loading')}</p>
      </div>
    );
  }

  return (
    <div className="settings-images-wrap">
      {pendingImage && (
        <ConfirmDialog
          title={tr(isFont(pendingImage) ? 'settings.fontDeleteTitle' : 'settings.imageDeleteTitle')}
          action={tr(isFont(pendingImage) ? 'settings.fontDeleteAction' : 'settings.imageDeleteAction')}
          onClose={() => setPendingImage(null)}
          onConfirm={() => { setPendingImage(null); void handleDelete(pendingImage); }}>
          {tr(isFont(pendingImage) ? 'settings.fontDeleteBody' : 'settings.imageDeleteBody', { name: nameOf(pendingImage) })}
        </ConfirmDialog>
      )}
      {compressionStats && (
        <p className="settings-compression-banner">
          {compressionStats.anyCompressed && compressionStats.totalBefore > compressionStats.totalAfter
            ? tr('settings.compressionAllSummary', {
                count: compressionStats.count,
                ...formatSavings(compressionStats.totalBefore, compressionStats.totalAfter),
              })
            : tr(compressionStats.allKept ? 'settings.compressionKeptAll' : 'settings.compressionTotal', {
                count: compressionStats.count,
                size: formatFileSize(compressionStats.totalAfter),
              })}
        </p>
      )}
      <h3 className="settings-subheading">{tr('settings.yourImages')}</h3>
      {files.length === 0 ? (
        <p className="muted-hint">{tr('settings.noImages')}</p>
      ) : (
        <ul className="settings-file-list">
          {(showAll ? biggest : biggest.slice(0, FEW)).map((row) => (
            <li key={row.id} className="settings-file-row">
              {row.url ? (
                <img src={row.url} alt="" className="settings-file-thumb" loading="lazy" decoding="async" />
              ) : (
                <div className="settings-file-thumb settings-file-thumb--empty" />
              )}
              <div className="settings-file-meta">
                <strong>{nameOf(row)}</strong>
                <span>
                  {row.originalSizeBytes && row.originalSizeBytes > row.sizeBytes
                    ? Object.values(formatSavings(row.originalSizeBytes, row.sizeBytes)).join(' → ')
                    : keptOriginal(row)
                      ? `${formatFileSize(row.sizeBytes)} · ${tr('settings.keptOriginalSmall')}`
                      : formatFileSize(row.sizeBytes)}
                </span>
              </div>
              <div className="settings-file-actions">
                {row.url && (
                  <a
                    href={row.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn--ghost btn--sm"
                  >
                    <ExternalLink size={13} />
                    <span>{tr('settings.openImage')}</span>
                  </a>
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--danger btn--sm"
                  disabled={deletingId === row.storageId}
                  onClick={() => setPendingImage(row)}
                >
                  <Trash2 size={13} />
                  <span>{tr('settings.deleteImage')}</span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {files.length > FEW && (
        <button type="button" className="btn btn--secondary btn--sm" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? tr('settings.showFewer') : tr('settings.showAll', { count: files.length })}</button>
      )}
      {fonts.length > 0 && (
        <>
          <h3 className="settings-subheading">{tr('settings.fontsHeading')}</h3>
          <p className="muted-hint">{tr('settings.fontsHint')}</p>
          <ul className="settings-file-list">
            {fonts.map((row) => (
              <li key={row.id} className="settings-file-row">
                <div className="settings-file-thumb settings-file-thumb--font" aria-hidden="true">Aa</div>
                <div className="settings-file-meta">
                  <strong>{nameOf(row)}</strong>
                  <span>{formatBytes(row.sizeBytes)}</span>
                </div>
                <div className="settings-file-actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--danger btn--sm"
                    disabled={deletingId === row.storageId}
                    onClick={() => setPendingImage(row)}
                  >
                    <Trash2 size={13} />
                    <span>{tr('settings.deleteImage')}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  onClose,
  onRequestRestore,
  restoring,
  onToast,
  onOpenItem,
  toClaude,
  onClaudeShown,
}) => {
  const { auth, syncMode, exportBackup } = useWorkspace();
  const tr = useT();
  const [lang, setLang] = useLanguage();
  const [theme, setTheme] = useTheme();
  const [bearStyle, setBearStyle] = useBearStyle();
  const [quality, setQuality] = useState<ImageQualityPreset>(() => getSavedImageQuality());
  const [nameDraft, setNameDraft] = useState(auth.user?.name ?? '');
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const [backingUp, setBackingUp] = useState(false);
  const [restoreWarnOpen, setRestoreWarnOpen] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const page = useRef<HTMLElement>(null);
  const [here, setHere] = useState('profile');
  const online = syncMode === 'convex' && Boolean(auth.sessionToken);
  const parts = ([['profile', tr('settings.profile'), Boolean(auth.user)], ['look', tr('settings.languageLook'), true], ['reminders', tr('settings.morning'), online], ['ai', tr('settings.bearAi'), online], ['claude', 'Claude', online], ['storage', tr('settings.storage'), true], ['backup', tr('settings.backupTitle'), true], ['bear', tr('settings.dressUp'), true], ['account', tr('settings.account'), syncMode === 'convex']] as [string, string, boolean][]).filter(([, , shown]) => shown);
  const jump = (id: string) => {
    const part = document.getElementById(`settings-${id}`);
    part?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    part?.focus({ preventScroll: true });
    setHere(id);
  };
  // The list on the left follows what is on screen.
  useEffect(() => {
    const layout = page.current;
    if (!layout) return;
    const look = () => {
      const top = layout.getBoundingClientRect().top + 120;
      const all = [...layout.querySelectorAll<HTMLElement>('.settings-part')];
      const last = layout.scrollTop + layout.clientHeight >= layout.scrollHeight - 4 ? all.at(-1) : all.filter((el) => el.getBoundingClientRect().top <= top).at(-1);
      if (last) setHere(last.id.replace('settings-', ''));
    };
    layout.addEventListener('scroll', look, { passive: true });
    return () => layout.removeEventListener('scroll', look);
  }, []);

  const furLabel = (furId: BearFurId) => {
    const map: Record<BearFurId, Parameters<typeof tr>[0]> = {
      honey: 'bear.furHoney',
      cocoa: 'bear.furCocoa',
      polar: 'bear.furPolar',
      matcha: 'bear.furMatcha',
      lavender: 'bear.furLavender',
      charcoal: 'bear.furCharcoal',
    };
    return tr(map[furId]);
  };

  const accessoryLabel = (accId: string, fallback: string) => {
    const map: Record<string, Parameters<typeof tr>[0]> = {
      none: 'bear.accNone',
      beret: 'bear.accBeret',
      glasses: 'bear.accGlasses',
      scarf: 'bear.accScarf',
      sprout: 'bear.accSprout',
      headphones: 'bear.accHeadphones',
    };
    const key = map[accId];
    return key ? tr(key) : fallback;
  };

  const usedBytes = auth.user?.usage?.storageBytes ?? 0;
  const fontBytes = auth.user?.usage?.fontBytes ?? 0;
  const maxMb = auth.user?.plan?.limits.maxStorageMb ?? 16;
  const maxBytes = maxMb !== null ? maxMb * 1024 * 1024 : null;
  const pct = Math.round(usageRatio(usedBytes, maxBytes) * 100);
  const designsUsed = auth.user?.usage?.designsCount ?? 0;
  const maxDesigns = auth.user?.plan?.limits.maxDesigns === undefined ? 25 : auth.user.plan.limits.maxDesigns;
  const designsPct = Math.round(usageRatio(designsUsed, maxDesigns) * 100);
  const designSystemsUsed = auth.user?.usage?.designSystemsCount ?? 0;
  const maxDesignSystems = auth.user?.plan?.limits.maxDesignSystems === undefined ? 1 : auth.user.plan.limits.maxDesignSystems;
  const maxDesignTokens = auth.user?.plan?.limits.maxDesignTokens === undefined ? 50 : auth.user.plan.limits.maxDesignTokens;
  const maxLibraryComponents = auth.user?.plan?.limits.maxLibraryComponents === undefined ? 10 : auth.user.plan.limits.maxLibraryComponents;

  const handleQualityChange = (preset: ImageQualityPreset) => {
    setQuality(preset);
    setSavedImageQuality(preset);
  };

  const handleSaveName = async () => {
    if (savingName) return;
    if (!nameDraft.trim()) { setNameDraft(auth.user?.name ?? ''); return; }
    if (syncMode !== 'convex' || nameDraft.trim() === auth.user?.name) return;
    setSavingName(true);
    try {
      await auth.updateProfile(nameDraft.trim());
      setNameSaved(true);
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setNameSaved(false), 2500);
    } catch (err) {
      onToast(friendlyError(err));
    } finally {
      setSavingName(false);
    }
  };

  return (
    <main className="settings-layout" aria-label={tr('settings.title')} ref={page}>
      <div className="settings-columns">
      <nav className="settings-toc" aria-label={tr('settings.parts')}>
        {parts.map(([id, label]) => (
          <a key={id} href={`#settings-${id}`} aria-current={here === id || undefined} onClick={(e) => { e.preventDefault(); jump(id); }}>{label}</a>
        ))}
      </nav>
      <div className="settings-container">
        <header className="settings-header">
          <h1>{tr('settings.title')}</h1>
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}>
            <X size={20} />
          </button>
        </header>

        {auth.user && (
          <section id="settings-profile" className="settings-part" tabIndex={-1}>
          <div className="settings-card">
            <h2 className="settings-card__title">
              <User size={16} />
              <span>{tr('settings.profile')}</span>
            </h2>
            <div className="settings-profile-row">
              {auth.user.avatarUrl ? (
                <img src={auth.user.avatarUrl} alt={auth.user.name} className="settings-avatar" referrerPolicy="no-referrer" />
              ) : (
                <span className="settings-avatar settings-avatar--initial">
                  {(auth.user.name[0] || 'B').toUpperCase()}
                </span>
              )}
              <form className="settings-profile-form" onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }}>
                <input
                  type="text"
                  autoComplete="off"
                  className="field-input"
                  value={nameDraft}
                  maxLength={80}
                  aria-label={tr('aria.name')}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => void handleSaveName()}
                />
                <span className="settings-saved" role="status">{savingName ? tr('thoughts.savingStatus') : nameSaved && <><Check size={13} aria-hidden="true" />{tr('thoughts.savedStatus')}</>}</span>
                <span className="muted-hint">{auth.user.email}</span>
              </form>
            </div>
            {syncMode === 'convex' && <AccountSecurity onToast={onToast} />}
          </div>
          </section>
        )}

        <section id="settings-look" className="settings-part" tabIndex={-1}>
          <div className="settings-card">
            <h2 className="settings-card__title">
              <Globe size={16} />
              <span>{tr('settings.languageLook')}</span>
            </h2>
            <h3 className="settings-subheading">{tr('settings.language')}</h3>
          <div className="choice-row" role="group" aria-label={tr('settings.language')}>
            {(
              [
                ['en', tr('settings.langEn')],
                ['id', tr('settings.langId')],
              ] as [Language, string][]
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                className="choice"
                aria-pressed={lang === code}
                onClick={() => setLang(code)}
              >
                {label}
              </button>
            ))}
          </div>
            <h3 className="settings-subheading">{tr('settings.appearance')}</h3>
          <div className="choice-row" role="group" aria-label={tr('settings.appearance')}>
            {(
              [
                ['light', tr('settings.themeLight'), Sun],
                ['dark', tr('settings.themeDark'), Moon],
                ['system', tr('settings.themeSystem'), Monitor],
              ] as [ThemeMode, string, typeof Sun][]
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                className="choice"
                aria-pressed={theme === id}
                onClick={() => setTheme(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>
          </div>
        </section>

        {syncMode === 'convex' && auth.sessionToken && (
          <section id="settings-reminders" className="settings-part" tabIndex={-1}>
        <MorningMailCard sessionToken={auth.sessionToken} onToast={onToast} />
          </section>
        )}

        {syncMode === 'convex' && auth.sessionToken && (
          <section id="settings-ai" className="settings-part" tabIndex={-1}>
          <AiRecapSettingsPanel
            sessionToken={auth.sessionToken}
            isAdmin={auth.user?.role === 'admin' || Boolean(auth.user?.adminPermissions?.includes('ai.manage'))}
            onToast={onToast}
          />
          </section>
        )}

        {syncMode === 'convex' && auth.sessionToken && (
          <section id="settings-claude" className="settings-part" tabIndex={-1}>
        <ClaudeSettingsCard sessionToken={auth.sessionToken} focus={toClaude} onFocused={onClaudeShown} onOpenItem={onOpenItem} onToast={onToast} />

          </section>
        )}

        <section id="settings-storage" className="settings-part" tabIndex={-1}>
        <div className="settings-card">
          <h2 className="settings-card__title">
            <HardDrive size={16} />
            <span>{tr('settings.storage')}</span>
          </h2>

          <div className="settings-storage-meter">
            <div className="settings-storage-meter__head">
              <strong>
                {tr('settings.storageUsed', {
                  used: formatBytes(usedBytes),
                  max: formatStorageCap(maxMb, lang),
                })}
              </strong>
              <span>{pct}%</span>
            </div>
            <div className="settings-storage-bar" role="progressbar" aria-label={tr('settings.storageUsed', { used: formatBytes(usedBytes), max: formatStorageCap(maxMb, lang) })} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="settings-storage-bar__fill" style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            {fontBytes > 0 && (
              <p className="muted-hint" style={{ margin: '6px 0 0' }}>
                {tr('settings.storageSplit', {
                  images: formatBytes(Math.max(0, usedBytes - fontBytes)),
                  fonts: formatBytes(fontBytes),
                })}
              </p>
            )}
          </div>

          {syncMode === 'convex' && auth.user?.plan && (
            <div className="settings-storage-meter" style={{ marginTop: 14 }}>
              <div className="settings-storage-meter__head">
                <strong>
                  {maxDesigns === null
                    ? tr('settings.designsUnlimited', { used: designsUsed })
                    : tr('settings.designsUsed', { used: designsUsed, max: maxDesigns })}
                </strong>
                {maxDesigns !== null && <span>{designsPct}%</span>}
              </div>
              {maxDesigns !== null && (
                <div className="settings-storage-bar" role="progressbar" aria-label={tr('settings.designsUsed', { used: designsUsed, max: maxDesigns })} aria-valuenow={designsPct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="settings-storage-bar__fill" style={{ width: `${Math.min(100, designsPct)}%` }} />
                </div>
              )}
              <p className="muted-hint" style={{ margin: '6px 0 0' }}>
                {tr('settings.designSystemsSummary', {
                  used: designSystemsUsed,
                  max: maxDesignSystems === null ? tr('settings.unlimitedLabel') : maxDesignSystems,
                  tokens: maxDesignTokens === null ? tr('settings.unlimitedLabel') : maxDesignTokens,
                  components: maxLibraryComponents === null ? tr('settings.unlimitedLabel') : maxLibraryComponents,
                })}
              </p>
            </div>
          )}

          <div className="settings-quality-group">
            <h3 className="settings-subheading">{tr('settings.imageQuality')}</h3>
            <div className="settings-quality-options" role="radiogroup" aria-label={tr('settings.imageQuality')}>
              {(
                [
                  ['balanced', tr('settings.qualityBalanced'), tr('settings.qualityBalancedHint')],
                  ['smaller', tr('settings.qualitySmaller'), tr('settings.qualitySmallerHint')],
                  ['original', tr('settings.qualityOriginal'), tr('settings.qualityOriginalHint')],
                ] as [ImageQualityPreset, string, string][]
              ).map(([preset, title, hint]) => (
                <button
                  key={preset}
                  type="button"
                  role="radio"
                  aria-checked={quality === preset}
                  className={`settings-quality-option ${quality === preset ? 'is-selected' : ''}`}
                  onClick={() => handleQualityChange(preset)}
                >
                  <strong>{title}</strong>
                  <span>{hint}</span>
                </button>
              ))}
            </div>
            {quality === 'original' && (
              <p className="settings-warning-note">
                <AlertTriangle size={14} />
                <span>{tr('settings.qualityOriginalHint')}</span>
              </p>
            )}
          </div>

          {syncMode === 'convex' && auth.sessionToken && (
            <ConvexImagesManager sessionToken={auth.sessionToken} onToast={onToast} />
          )}
        </div>

        </section>

        <section id="settings-backup" className="settings-part" tabIndex={-1}>
                <div className="settings-card">
          <h2 className="settings-card__title">
            <Download size={16} />
            <span>{tr('settings.backupTitle')}</span>
          </h2>
          <div className="settings-account-actions">
            <button
              type="button"
              className="btn btn--secondary"
              disabled={backingUp}
              onClick={async () => {
                setBackingUp(true);
                try {
                  const summary = await exportBackup();
                  onToast(
                    tr('settings.backupSummary', {
                      spaces: summary.spaces,
                      items: summary.items,
                      designs: summary.designs,
                    })
                  );
                } catch {
                  onToast(tr('settings.backupFailed'));
                } finally {
                  setBackingUp(false);
                }
              }}
            >
              <Download size={15} />
              <span>{backingUp ? tr('settings.backingUp') : tr('settings.backup')}</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={restoring}
              onClick={() => setRestoreWarnOpen(true)}
            >
              <Upload size={15} />
              <span>{restoring ? tr('settings.restoring') : tr('settings.restore')}</span>
            </button>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) onRequestRestore(file);
              }}
            />
            {restoreWarnOpen && (
              <ConfirmDialog
                title={tr('settings.restoreWarnTitle')}
                action={tr('settings.restoreWarnAction')}
                onClose={() => setRestoreWarnOpen(false)}
                onConfirm={() => {
                  setRestoreWarnOpen(false);
                  restoreInputRef.current?.click();
                }}
              >
                {tr('settings.restoreWarnBody')}
              </ConfirmDialog>
            )}
          </div>
        </div>
        </section>

        <section id="settings-bear" className="settings-part" tabIndex={-1}>
        <div className="settings-card">
          <h2 className="settings-card__title">
            <BearAvatar mood="happy" size={24} />
            <span>{tr('settings.dressUp')}</span>
          </h2>
          <div className="bear-wardrobe">
            <div className="bear-wardrobe__preview">
              <BearAvatar mood="happy" size={76} />
            </div>
            <div className="bear-wardrobe__controls">
              <span className="settings-subheading">{lang === 'id' ? 'Warna' : 'Color'}</span>
              <div className="choice-row">
                {(Object.keys(BEAR_FURS) as BearFurId[]).map((furId) => (
                  <button
                    key={furId}
                    type="button"
                    className="choice"
                    aria-pressed={bearStyle.fur === furId}
                    onClick={() => setBearStyle({ ...bearStyle, fur: furId })}
                  >
                    <span
                      className={`palette-chip-dot ${furId === 'polar' ? 'palette-chip-dot--polar' : ''}`}
                      style={{ backgroundColor: BEAR_FURS[furId].fur }}
                    />
                    <span>{furLabel(furId)}</span>
                  </button>
                ))}
              </div>
              <span className="settings-subheading">{lang === 'id' ? 'Aksesori' : 'Accessory'}</span>
              <div className="choice-row">
                {BEAR_ACCESSORIES.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    className="choice"
                    aria-pressed={bearStyle.accessory === acc.id}
                    onClick={() => setBearStyle({ ...bearStyle, accessory: acc.id })}
                  >
                    {accessoryLabel(acc.id, acc.label)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        </section>

        {syncMode === 'convex' && (
          <section id="settings-account" className="settings-part settings-part--account" tabIndex={-1}>
            <div className="settings-card">
              <h2 className="settings-card__title"><LogOut size={16} /><span>{tr('settings.account')}</span></h2>
              {auth.user && <p className="muted-hint">{tr('settings.signedInAs', { email: auth.user.email })}</p>}
              <button type="button" className="btn btn--secondary btn--danger settings-signout" onClick={() => void auth.logout()}>
                <LogOut size={15} /><span>{tr('settings.signOut')}</span>
              </button>
            </div>
          </section>
        )}
      </div>
      </div>
    </main>
  );
};
