import React, { useState } from 'react';
import { ArrowUpRight, Check, Undo2 } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import type { BatchState as Status, BearLimitMeta, BearResult, Decision, ReviewFilter } from '../../convex/bearTools';
import { useLanguage, type Language } from '../i18n/translations';
import { clockText } from '../utils/clock';
import { dayKey, whenLabel } from '../utils/dueDates';
import { repeatLabel } from '../utils/repeat';
import { formatPlanDisplayName, formatResetTime } from '../utils/planLimits';
import { useResilientMutation } from '../utils/useResilientConvex';
import { parseBearText, plainBearText, type BearNoteRef } from '../utils/bearText';
import type { EntityKind } from '../types/workspace';

export type Batch = NonNullable<BearResult['batch']>;
const decideRef = makeFunctionReference<'mutation'>('bear:decide');

const errors: Record<string, [string, string]> = {
  off: ['Bear AI is off. Turn it on in Settings.', 'AI Beruang nonaktif. Aktifkan di Pengaturan.'],
  guard: ['I can help with ideas and notes in plain words. Try a shorter request without code or commands.', 'Aku bisa bantu dengan ide dan catatan. Coba permintaan singkat tanpa kode atau perintah sistem.'],
  delete: ['I can’t delete items yet. Nothing changed.', 'Aku belum bisa menghapus item. Tidak ada perubahan.'],
  date: ['That date doesn’t look valid. Choose today or a future date.', 'Tanggal itu belum valid. Pilih hari ini atau tanggal mendatang.'],
  size: ['I can change up to 20 items at once. Narrow down which ones to edit.', 'Aku bisa mengubah maksimal 20 item sekaligus. Persempit item yang ingin diubah.'],
  which: ['More than one item matched. Name the exact title or space you mean.', 'Ada lebih dari satu item yang cocok. Sebutkan judul atau ruang yang kamu maksud.'],
  space: ['I couldn’t find that space. Check the space name and try again.', 'Ruang itu tidak ditemukan. Cek nama ruangnya lalu coba lagi.'],
  same_space: ['That item is already in that space. Choose a different destination space.', 'Item itu sudah berada di ruang tersebut. Pilih ruang tujuan yang berbeda.'],
  no_access: ['You don’t have permission to edit or move that item.', 'Kamu tidak punya izin untuk mengubah atau memindahkan item itu.'],
  missing: ['No matching items were found. Check the title or space name.', 'Tidak ada item yang cocok. Cek kembali judul atau nama ruangnya.'],
  limit: ['Your monthly Bear AI message limit has been reached. Nothing changed.', 'Batas pesan bulanan AI Beruang milikmu sudah tercapai. Tidak ada perubahan.'],
  limit_global: ['beRuang’s shared Bear AI capacity is full for now — this isn’t your personal limit. Nothing changed.', 'Kapasitas AI Beruang bersama sedang penuh sementara — bukan batas pribadimu. Tidak ada perubahan.'],
  daily: ['Your daily Bear AI change limit has been reached. Nothing changed. Try again tomorrow.', 'Batas harian perubahan AI Beruang sudah tercapai. Tidak ada perubahan. Coba lagi besok.'],
  recall: ['No Recall questions are ready for this yet. Check Recall settings or try a longer private note.', 'Belum ada pertanyaan Ingat lagi yang siap. Cek pengaturan Ingat lagi atau coba catatan pribadi yang lebih lengkap.'],
  changed: ['An item or your access changed before saving. Nothing was applied. Please ask again.', 'Item atau aksesmu berubah sebelum disimpan. Tidak ada perubahan. Coba minta lagi.'],
  invalid: ['Bear AI couldn’t match that request to an action. Try naming the item or space.', 'AI Beruang belum bisa mencocokkan permintaan itu ke aksi. Coba sebutkan judul item atau ruangnya.'],
  ai_error: ['Bear AI had trouble reaching or reading the AI response. Please try again.', 'AI Beruang mengalami kendala saat memproses permintaan. Coba lagi sebentar ya.'],
  network: ['Could not reach Bear AI right now. Check your connection and try again.', 'Belum bisa terhubung ke AI Beruang sekarang. Cek koneksimu lalu coba lagi.'],
  save: ['Could not verify whether the change saved. Retry to check its status.', 'Belum bisa memastikan perubahan tersimpan. Coba lagi untuk memeriksa statusnya.'],
  plan: ['Your plan limit prevented this batch. Nothing changed.', 'Batas paketmu tercapai. Tidak ada perubahan.'],
};

export function bearError(code: string, lang: Language, detail?: string, limitMeta?: BearLimitMeta) {
  if (detail && detail.trim()) return plainBearText(detail.trim());
  if (limitMeta) {
    const reset = formatResetTime(limitMeta.resetAt, lang);
    if (limitMeta.scope === 'global') {
      return lang === 'id'
        ? `Kapasitas AI Beruang bersama sedang penuh sementara — bukan batas pribadimu. Tidak ada perubahan. Kuota reset pada ${reset}.`
        : `beRuang’s shared Bear AI capacity is full for now — this isn’t your personal limit. Nothing changed. It resets on ${reset}.`;
    }
    if (limitMeta.scope === 'user') {
      const displayPlan =
        limitMeta.planSlug || limitMeta.planName
          ? ` (${formatPlanDisplayName({ slug: limitMeta.planSlug, name: limitMeta.planName }, lang)})`
          : '';
      return lang === 'id'
        ? `Kamu sudah memakai seluruh ${limitMeta.limit} pesan AI Beruang bulan ini${displayPlan} (${limitMeta.used}/${limitMeta.limit}). Tidak ada perubahan. Kuota reset pada ${reset}.`
        : `You’ve used all ${limitMeta.limit} Bear AI messages this month${displayPlan} (${limitMeta.used}/${limitMeta.limit}). Nothing changed. Resets on ${reset}.`;
    }
  }
  return (errors[code] ?? errors.ai_error)[lang === 'id' ? 1 : 0];
}

const verbs: Record<string, [string, string]> = {
  create_task: ['Create task', 'Buat tugas'], update_task: ['Update task', 'Ubah tugas'],
  create_thought: ['Save thought', 'Simpan pikiran'], create_board_card: ['Create Board card', 'Buat kartu Papan'],
  add_checklist_items: ['Add checklist items', 'Tambah item daftar centang'],
  add_tags: ['Add tags', 'Tambah tag'], remove_tags: ['Remove tags', 'Hapus tag'],
  move_items: ['Move', 'Pindahkan'], add_to_recall: ['Add to Recall', 'Tambahkan ke Ingat lagi'],
  connect_notes: ['Connect notes', 'Hubungkan catatan'],
};

const results: typeof verbs = {
  create_task: ['Task created', 'Tugas dibuat'], update_task: ['Task updated', 'Tugas diubah'],
  create_thought: ['Thought saved', 'Pikiran disimpan'], create_board_card: ['Board card created', 'Kartu Papan dibuat'],
  add_checklist_items: ['Checklist updated', 'Daftar centang diperbarui'],
  add_tags: ['Tags added', 'Tag ditambahkan'], remove_tags: ['Tags removed', 'Tag dihapus'],
  move_items: ['Moved', 'Dipindahkan'], add_to_recall: ['Added to Recall', 'Ditambahkan ke Ingat lagi'],
  connect_notes: ['Notes connected', 'Catatan dihubungkan'],
};

export function BearRichText({
  text,
  notes,
  onOpenNote,
}: {
  text: string;
  notes?: BearNoteRef[];
  onOpenNote?: (id: string, spaceId: string) => void;
}) {
  const parts = parseBearText(text, notes);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.type === 'text') return <React.Fragment key={idx}>{part.value}</React.Fragment>;
        if (part.target && onOpenNote) {
          return (
            <button
              key={idx}
              type="button"
              className="bear-inline-link"
              onClick={() => onOpenNote(part.target!.id, part.target!.spaceId)}
            >
              {part.title}
            </button>
          );
        }
        return <span key={idx}>{part.title}</span>;
      })}
    </>
  );
}

interface Props {
  batch: Batch;
  sessionToken: string;
  status: Status;
  onStatus: (status: Status) => void;
  onChanged: () => Promise<void>;
  openItem: (kind: EntityKind, id: string, space?: string) => void;
  notes?: BearNoteRef[];
  review: (filter: ReviewFilter) => void;
  onBusy: (busy: boolean) => void;
  disabled: boolean;
}

export function BearBatch({ batch, sessionToken, status, onStatus, onChanged, openItem, notes, review, onBusy, disabled }: Props) {
  const [lang] = useLanguage();
  const id = lang === 'id';
  const decide = useResilientMutation<Status>(decideRef, 'bear:decide');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const openNote = (noteId: string, spaceId: string) => openItem('thought', noteId, spaceId);

  const run = async (decision: Decision) => {
    if (running || disabled) return;
    setRunning(true);
    onBusy(true);
    setError('');
    try {
      const state = await decide({ sessionToken, batchId: batch.id, today: dayKey(), decision });
      onStatus(state);
      if (state !== 'cancelled') await onChanged();
      const firstRecall = batch.steps.find(s => s.questions?.length);
      if (state === 'done' && firstRecall) {
        const recallCount = batch.steps.filter(s => s.questions?.length).length;
        review(recallCount > 1 && firstRecall.topic ? { topic: firstRecall.topic } : { sourceId: firstRecall.id });
      }
    } catch (e) {
      const message = String(e);
      setError(message.match(/bear_(daily|off|date|changed|recall|no_access|same_space|invalid)/)?.[1] ?? (/plan limit/i.test(message) ? 'plan' : 'save'));
    } finally {
      setRunning(false);
      onBusy(false);
    }
  };
  const done = status === 'done';
  const n = batch.steps.length;
  const count = id ? n + ' perubahan' : n + (n === 1 ? ' change' : ' changes');
  const heading = done ? (id ? 'Tersimpan' : 'Saved') : (id ? 'Tinjau' : 'Review');
  if (status === 'undone' || status === 'cancelled') return <p role="status">
    {status === 'undone' ? (id ? 'Perubahan diurungkan.' : 'Changes undone.') : (id ? 'Dibatalkan. Tidak ada perubahan.' : 'Cancelled. Nothing changed.')}
  </p>;
  return <section className="bear-batch" data-state={status} aria-label={heading + ' · ' + count}>
    <strong role="status">{done && <Check size={16} />} {heading} · {count}</strong>
    <ol>
      {batch.steps.map(s => {
        const rawPrimary = s.tool === 'create_thought' ? s.text! : s.label;
        const cleanPrimary = plainBearText(rawPrimary);
        const link = (name: string, item: string, space?: string) => {
          const cleanName = plainBearText(name);
          return done ?
            <button type="button" className="bear-item-link" aria-label={(id ? 'Buka ' : 'Open ') + cleanName}
              onClick={() => openItem(s.kind, item, space)}>{cleanName}<ArrowUpRight size={13} /></button>
            : <b><BearRichText text={name} notes={notes} onOpenNote={openNote} /></b>;
        };
        return <li key={s.id}>
          <div className="bear-batch-verb">{(done ? results : verbs)[s.tool][id ? 1 : 0]} {s.tags?.map(t => '#' + t).join(' ')}</div>
          {done ? link(cleanPrimary, s.id, s.spaceId) : link(rawPrimary, s.id, s.spaceId)}
          {s.title && <> → <b><BearRichText text={s.title} notes={notes} onOpenNote={openNote} /></b></>}
          {s.second && <> ↔ {link(s.secondLabel!, s.second, s.secondSpace)}</>}
          {s.text && s.tool !== 'create_thought' && <p><BearRichText text={s.text} notes={notes} onOpenNote={openNote} /></p>}
          {s.items?.map((t, i) => <p key={i}>□ <BearRichText text={t} notes={notes} onOpenNote={openNote} /></p>)}
          {s.questions?.map((q, i) => <p key={i}><BearRichText text={q.question} notes={notes} onOpenNote={openNote} /> · <BearRichText text={q.answer} notes={notes} onOpenNote={openNote} /></p>)}
          <div className="bear-batch-meta">
            {s.done !== undefined && (s.done ? (id ? 'Selesai · ' : 'Done · ') : (id ? 'Belum selesai · ' : 'Open · '))}
            {s.dueDate && (id ? 'Tenggat ' : 'Due ') + whenLabel(s, lang) + ' · '}
            {!s.dueDate && s.dueTime && (id ? 'Jam ' : 'At ') + clockText(s.dueTime, lang) + ' · '}
            {s.repeat && (s.repeat === 'none' ? (id ? 'Tidak berulang lagi' : 'No longer repeats') : repeatLabel(s.repeat, lang)) + ' · '}
            {s.fromName && s.fromName + ' → '}{s.space}{s.shared && (id ? ' (bersama)' : ' (shared)')}
          </div>
        </li>;
      })}
    </ol>
    {error && <p role="alert">{bearError(error, lang)}</p>}
    <div className="bear-batch-actions">
      {running ? <span role="status">{id ? 'Memproses…' : 'Working…'}</span> : done ?
        <button type="button" className="btn btn--secondary btn--sm" disabled={disabled} onClick={() => void run('undo')}>
          <Undo2 size={14} />{id ? 'Urungkan' : 'Undo'}
        </button> : <>
          <button type="button" className="btn btn--primary btn--sm" disabled={disabled} onClick={() => void run('confirm')}>{id ? 'Konfirmasi' : 'Confirm'}</button>
          <button type="button" className="btn btn--secondary btn--sm" disabled={disabled} onClick={() => void run('cancel')}>{id ? 'Batal' : 'Cancel'}</button>
        </>}
    </div>
  </section>;
}
