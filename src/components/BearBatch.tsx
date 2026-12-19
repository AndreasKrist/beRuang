import React, { useState } from 'react';
import { ArrowUpRight, Check, Undo2 } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import type { BatchState as Status, BearResult, Decision, ReviewFilter } from '../../convex/bearTools';
import { useLanguage, type Language } from '../i18n/translations';
import { dayKey, dueLabel } from '../utils/dueDates';
import { useResilientMutation } from '../utils/useResilientConvex';
import type { EntityKind } from '../types/workspace';

export type Batch = NonNullable<BearResult['batch']>;
const decideRef = makeFunctionReference<'mutation'>('bear:decide');

const errors: Record<string, [string, string]> = {
  off: ['Bear AI is off. Check Settings.', 'AI Beruang nonaktif. Cek Pengaturan.'],
  guard: ['I can help with ideas and notes in plain words. Try a shorter request without code or commands.', 'Aku bisa bantu dengan ide dan catatan. Coba permintaan singkat tanpa kode atau perintah sistem.'],
  delete: ['I can’t delete items yet. Nothing changed.', 'Aku belum bisa menghapus item. Tidak ada perubahan.'],
  date: ['Which date did you mean? Please choose today or later.', 'Tanggal berapa? Pilih hari ini atau setelahnya.'],
  size: ['I can change up to 20 items at once. Which ones should I use?', 'Aku bisa mengubah maksimal 20 item sekaligus. Pilih yang mana?'],
  which: ['Which item do you mean? Give me its title and space.', 'Item yang mana? Sebutkan judul dan ruangnya.'],
  space: ['Which space should I use? Moves need two different spaces you own.', 'Pakai ruang mana? Untuk memindahkan, pilih dua ruang berbeda milikmu.'],
  missing: ['I found no matching items to use. Which title or space should I try?', 'Belum ada item yang cocok. Coba judul atau ruang apa?'],
  limit: ['The Bear AI usage limit has been reached. Nothing changed.', 'Batas penggunaan AI Beruang tercapai. Tidak ada perubahan.'],
  daily: ['Free allows 20 changes per day. Nothing changed. Try again tomorrow.', 'Paket Gratis bisa mengubah 20 item per hari. Tidak ada perubahan. Coba lagi besok.'],
  recall: ['No questions are available for this yet. Check Recall settings or try another private note.', 'Belum ada pertanyaan yang tersedia. Cek pengaturan Ingat lagi atau coba catatan pribadi lain.'],
  changed: ['An item or your access changed. Nothing was applied. Please ask again.', 'Item atau aksesmu berubah. Tidak ada perubahan yang disimpan. Coba minta lagi.'],
  invalid: ['I couldn’t prepare that. Try a shorter request with exact titles.', 'Aku belum bisa menyiapkannya. Coba permintaan singkat dengan judul yang tepat.'],
  network: ['I couldn’t reach Bear. Please try again.', 'Belum bisa terhubung ke Beruang. Coba lagi.'],
  save: ['I couldn’t verify the change. Retry to check its status.', 'Perubahan belum bisa dipastikan. Coba lagi untuk memeriksa statusnya.'],
  plan: ['Your plan limit prevented this batch. Nothing changed.', 'Batas paketmu tercapai. Tidak ada perubahan.'],
};
export function bearError(code: string, lang: Language) {
  return (errors[code] ?? errors.invalid)[lang === 'id' ? 1 : 0];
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

interface Props {
  batch: Batch;
  sessionToken: string;
  status: Status;
  onStatus: (status: Status) => void;
  onChanged: () => Promise<void>;
  openItem: (kind: EntityKind, id: string, space?: string) => void;
  review: (filter: ReviewFilter) => void;
  onBusy: (busy: boolean) => void;
  disabled: boolean;
}

export function BearBatch({ batch, sessionToken, status, onStatus, onChanged, openItem, review, onBusy, disabled }: Props) {
  const [lang] = useLanguage();
  const id = lang === 'id';
  const decide = useResilientMutation<Status>(decideRef, 'bear:decide');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const run = async (decision: Decision) => {
    if (running || disabled) return;
    setRunning(true);
    onBusy(true);
    setError('');
    try {
      const state = await decide({ sessionToken, batchId: batch.id, today: dayKey(), decision });
      onStatus(state);
      if (state !== 'cancelled') await onChanged();
      if (state === 'done' && batch.steps[0].questions) review({ sourceId: batch.steps[0].id });
    } catch (e) {
      const message = String(e);
      setError(message.match(/bear_(daily|off|date|changed|recall|invalid)/)?.[1] ?? (/plan limit/i.test(message) ? 'plan' : 'save'));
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
        const link = (name: string, item: string, space?: string) => done ?
          <button type="button" className="bear-item-link" aria-label={(id ? 'Buka ' : 'Open ') + name}
            onClick={() => openItem(s.kind, item, space)}>{name}<ArrowUpRight size={13} /></button> : <b>{name}</b>;
        return <li key={s.id}>
          <div className="bear-batch-verb">{(done ? results : verbs)[s.tool][id ? 1 : 0]} {s.tags?.map(t => '#' + t).join(' ')}</div>
          {link(s.tool === 'create_thought' ? s.text! : s.label, s.id, s.spaceId)}
          {s.title && <> → <b>{s.title}</b></>}
          {s.second && <> ↔ {link(s.secondLabel!, s.second, s.secondSpace)}</>}
          {s.text && s.tool !== 'create_thought' && <p>{s.text}</p>}
          {s.items?.map((t,i) => <p key={i}>□ {t}</p>)}
          {s.questions?.map((q,i) => <p key={i}>{q.question} · {q.answer}</p>)}
          <div className="bear-batch-meta">
            {s.done !== undefined && (s.done ? (id ? 'Selesai · ' : 'Done · ') : (id ? 'Belum selesai · ' : 'Open · '))}
            {s.dueDate && (id ? 'Tenggat ' : 'Due ') + dueLabel(s.dueDate, new Date(), lang) + ' · '}
            {s.fromName && s.fromName + ' → '}{s.space}{s.shared && (id ? ' (bersama)' : ' (shared)')}
          </div>
        </li>;
      })}
    </ol>
    {error && <p role="alert">{bearError(error, lang)}</p>}
    <div className="bear-batch-actions">
      {running ? <span role="status">{id ? 'Memproses…' : 'Working…'}</span> : done ?
        <button type="button" className="btn btn--secondary btn--sm" disabled={disabled} onClick={() => void run('undo')}>
          <Undo2 size={14}/>{id ? 'Urungkan' : 'Undo'}
        </button> : <>
          <button type="button" className="btn btn--primary btn--sm" disabled={disabled} onClick={() => void run('confirm')}>{id ? 'Konfirmasi' : 'Confirm'}</button>
          <button type="button" className="btn btn--secondary btn--sm" disabled={disabled} onClick={() => void run('cancel')}>{id ? 'Batal' : 'Cancel'}</button>
        </>}
    </div>
  </section>;
}
