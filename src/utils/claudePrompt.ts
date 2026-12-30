/* What is said to Claude about one task. The button in the app and the prompt in Claude's own menu say the same. */

const oneLine = (title: string): string => title.replace(/\s+/g, ' ').trim().slice(0, 240);

export function taskPrompt(task: { id: string; title: string }, lang: 'en' | 'id'): string {
  const title = oneLine(task.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Siapkan tugas "${title}" (id: ${task.id}). Baca dulu dengan get_task, termasuk catatan, link, file dan thought yang terhubung. Lalu buat: (1) apa sebenarnya hasil yang dibutuhkan, (2) langkah kecil berurutan, yang pertama bisa langsung dikerjakan, (3) draf atau bahan awal kalau memungkinkan, (4) pertanyaan yang perlu aku jawab. Setelah itu simpan hasilnya ke tugas ini dengan add_task_note.`
    : `Use the beRuang connector. Prepare the task "${title}" (id: ${task.id}). Read it first with get_task, including its notes, links, files and connected thoughts. Then write: (1) what result is really needed, (2) small steps in order, the first one something I can do right away, (3) a draft or starting material if possible, (4) questions I need to answer. After that, save the result to this task with add_task_note.`;
}

export function nowPrompt(lang: 'en' | 'id'): string {
  return lang === 'id'
    ? 'Pakai get_today, lalu sarankan SATU hal yang paling layak aku kerjakan sekarang dan alasannya, plus langkah pertama yang bisa langsung dimulai.'
    : 'Use get_today, then suggest the ONE thing most worth doing now and why, plus a first step I can start right away.';
}
