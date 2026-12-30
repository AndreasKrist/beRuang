/* What is said to Claude about one task. The button in the app and the prompt in Claude's own menu say the same. */

const oneLine = (title: string): string => title.replace(/\s+/g, ' ').trim().slice(0, 240);

export function taskPrompt(task: { id: string; title: string }, lang: 'en' | 'id'): string {
  const title = oneLine(task.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Siapkan tugas "${title}" (id: ${task.id}). Baca dulu dengan get_task, termasuk catatan, link, file dan thought yang terhubung. Lalu buat: (1) apa sebenarnya hasil yang dibutuhkan, (2) langkah kecil berurutan, yang pertama bisa langsung dikerjakan, (3) draf atau bahan awal kalau memungkinkan, (4) pertanyaan yang perlu aku jawab. Setelah itu simpan hasilnya ke tugas ini dengan add_task_note.`
    : `Use the beRuang connector. Prepare the task "${title}" (id: ${task.id}). Read it first with get_task, including its notes, links, files and connected thoughts. Then write: (1) what result is really needed, (2) small steps in order, the first one something I can do right away, (3) a draft or starting material if possible, (4) questions I need to answer. After that, save the result to this task with add_task_note.`;
}

/** For a task with a note about how far it got: another chat goes on where the last one stopped. */
export function continuePrompt(task: { id: string; title: string }, lang: 'en' | 'id'): string {
  const title = oneLine(task.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Lanjutkan tugas "${title}" (id: ${task.id}). Baca tugas ini dengan get_task, termasuk catatan progress terakhir, dan brief ruangnya lewat get_context. Ringkas posisi terakhir dalam 3 baris, lalu lanjutkan langkah berikutnya bersamaku. Di akhir, simpan progress baru dengan add_task_note, kind progress: sampai mana, dan langkah berikutnya.`
    : `Use the beRuang connector. Go on with the task "${title}" (id: ${task.id}). Read it with get_task, including the last progress note, and the brief of its space with get_context. Sum up where it stands in 3 lines, then do the next step together with me. At the end, save the new progress with add_task_note, kind progress: how far it got, and what comes next.`;
}

/** For work that was asked for by email or chat. Where that is read is up to Claude and the person: beRuang only gets the tasks. */
export function requestPrompt(space: { id: string; name: string } | null, lang: 'en' | 'id'): string {
  const where = space && `"${oneLine(space.name)}" (space_id: ${space.id})`;
  return lang === 'id'
    ? `Dari request kerja yang aku tempel atau yang aku tunjuk, buat tugas di beRuang dengan create_tasks${where ? `, di ruang ${where}` : ''}. Satu tugas per permintaan yang jelas: judul singkat dengan kata kerja, tenggat kalau disebut, sumbernya (siapa, kapan, link) di source, dan id pesannya di dedupe_key. Kalau satu pesan berisi beberapa permintaan, tambahkan nomor di dedupe_key. Tanyakan dulu kalau ${where ? 'tenggatnya' : 'ruang atau tenggatnya'} tidak jelas. Jangan membalas email atau pesan apa pun. Terakhir, tunjukkan daftar tugas yang dibuat.`
    : `From the work requests I paste or point to, make tasks in beRuang with create_tasks${where ? `, in the space ${where}` : ''}. One task for each clear request: a short title that starts with a verb, the due date if one is given, where it came from (who, when, link) in source, and the id of the message in dedupe_key. When one message holds several requests, add a number to the dedupe_key. Ask me first when ${where ? 'the due date isn’t' : 'the space or the due date isn’t'} clear. Don’t answer any email or message. At the end, show the tasks you made.`;
}

export function nowPrompt(lang: 'en' | 'id'): string {
  return lang === 'id'
    ? 'Pakai get_today, lalu sarankan SATU hal yang paling layak aku kerjakan sekarang dan alasannya, plus langkah pertama yang bisa langsung dimulai.'
    : 'Use get_today, then suggest the ONE thing most worth doing now and why, plus a first step I can start right away.';
}
