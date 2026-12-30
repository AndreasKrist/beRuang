/* What is said to Claude. The buttons in the app and the prompts in Claude's own menu say the same (`convex/mcp.ts`). */

type Lang = 'en' | 'id';
interface Named { id: string; title: string }

const oneLine = (title: string): string => title.replace(/\s+/g, ' ').trim().slice(0, 240);

export function taskPrompt(task: Named, lang: Lang): string {
  const title = oneLine(task.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Siapkan tugas "${title}" (id: ${task.id}). Baca dulu dengan get_task, termasuk catatan, link, file dan thought yang terhubung. Lalu buat: (1) apa sebenarnya hasil yang dibutuhkan, (2) langkah kecil berurutan, yang pertama bisa langsung dikerjakan, (3) draf atau bahan awal kalau memungkinkan, (4) pertanyaan yang perlu aku jawab. Setelah itu simpan hasilnya ke tugas ini dengan add_task_note. Kalau ada langkah, simpan juga sebagai sub-tugas dengan add_subtasks.`
    : `Use the beRuang connector. Prepare the task "${title}" (id: ${task.id}). Read it first with get_task, including its notes, links, files and connected thoughts. Then write: (1) what result is really needed, (2) small steps in order, the first one something I can do right away, (3) a draft or starting material if possible, (4) questions I need to answer. After that, save the result to this task with add_task_note. If there are steps, save them as sub-tasks too, with add_subtasks.`;
}

export function splitPrompt(task: Named, lang: Lang): string {
  const title = oneLine(task.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Pecah tugas "${title}" (id: ${task.id}) jadi langkah kecil. Baca dulu dengan get_task. Buat 3 sampai 8 sub-tugas, masing-masing paling lama 30 menit dan diawali kata kerja. Yang pertama harus bisa langsung aku kerjakan tanpa menunggu apa pun. Jangan mengulang sub-tugas yang sudah ada. Simpan dengan add_subtasks, lalu sebutkan langkah pertamanya.`
    : `Use the beRuang connector. Break the task "${title}" (id: ${task.id}) down into small steps. Read it first with get_task. Make 3 to 8 sub-tasks, each 30 minutes at most and starting with a verb. The first one must be something I can do right away without waiting for anything. Don’t repeat sub-tasks that are already there. Save them with add_subtasks, then tell me the first step.`;
}

/** For a task that is done in Claude Code: it gets a prompt that needs no further explanation. */
export function codePrompt(task: Named, lang: Lang): string {
  const title = oneLine(task.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Tulis satu prompt lengkap untuk mengerjakan tugas "${title}" (id: ${task.id}) di Claude Code. Baca dulu tugasnya dengan get_task dan brief ruangnya dengan get_context. Tanyakan dulu kalau ada hal penting yang belum jelas. Isi prompt-nya: (1) tujuan dan konteks yang cukup untuk dipahami tanpa membaca hal lain, (2) hasil yang diharapkan, (3) langkah berurutan, dimulai dengan membaca kode dan aturan proyeknya, (4) aturan tes: jalankan tes dan build sebelum selesai, dan laporkan hasilnya apa adanya, (5) jangan deploy dan jangan menghapus data tanpa izinku. Simpan dengan save_prompt: for claude-code, task_id ${task.id}, di ruang tugas ini.`
    : `Use the beRuang connector. Write one full prompt for doing the task "${title}" (id: ${task.id}) in Claude Code. First read the task with get_task and the brief of its space with get_context. Ask me first if something important isn’t clear. The prompt has: (1) the goal and enough background to understand it without reading anything else, (2) the result that is expected, (3) steps in order, starting with reading the code and the rules of the project, (4) rules for testing: run the tests and the build before finishing, and report the results as they are, (5) no deploying and no deleting of data without my permission. Save it with save_prompt: for claude-code, task_id ${task.id}, in the space of this task.`;
}

/** For a task with a note about how far it got: another chat goes on where the last one stopped. */
export function continuePrompt(task: Named, lang: Lang): string {
  const title = oneLine(task.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Lanjutkan tugas "${title}" (id: ${task.id}). Baca tugas ini dengan get_task, termasuk catatan progress terakhir, dan brief ruangnya lewat get_context. Ringkas posisi terakhir dalam 3 baris, lalu lanjutkan langkah berikutnya bersamaku. Di akhir, simpan progress baru dengan add_task_note, kind progress: sampai mana, dan langkah berikutnya.`
    : `Use the beRuang connector. Go on with the task "${title}" (id: ${task.id}). Read it with get_task, including the last progress note, and the brief of its space with get_context. Sum up where it stands in 3 lines, then do the next step together with me. At the end, save the new progress with add_task_note, kind progress: how far it got, and what comes next.`;
}

/** For work that was asked for by email or chat. Where that is read is up to Claude and the person: beRuang only gets the tasks. */
export function requestPrompt(space: { id: string; name: string } | null, lang: Lang): string {
  const where = space && `"${oneLine(space.name)}" (space_id: ${space.id})`;
  return lang === 'id'
    ? `Dari request kerja yang aku tempel atau yang aku tunjuk, buat tugas di beRuang dengan create_tasks${where ? `, di ruang ${where}` : ''}. Satu tugas per permintaan yang jelas: judul singkat dengan kata kerja, tenggat kalau disebut, sumbernya (siapa, kapan, link) di source, dan id pesannya di dedupe_key. Kalau satu pesan berisi beberapa permintaan, tambahkan nomor di dedupe_key. Tanyakan dulu kalau ${where ? 'tenggatnya' : 'ruang atau tenggatnya'} tidak jelas. Jangan membalas email atau pesan apa pun. Terakhir, tunjukkan daftar tugas yang dibuat.`
    : `From the work requests I paste or point to, make tasks in beRuang with create_tasks${where ? `, in the space ${where}` : ''}. One task for each clear request: a short title that starts with a verb, the due date if one is given, where it came from (who, when, link) in source, and the id of the message in dedupe_key. When one message holds several requests, add a number to the dedupe_key. Ask me first when ${where ? 'the due date isn’t' : 'the space or the due date isn’t'} clear. Don’t answer any email or message. At the end, show the tasks you made.`;
}

export function dayPrompt(lang: Lang): string {
  return lang === 'id'
    ? 'Pakai connector beRuang. Bantu aku merencanakan hari ini. Baca dulu get_today dan get_context. Lalu: (1) pilih paling banyak 3 prioritas dan jelaskan alasannya, (2) susun blok waktu yang realistis mulai dari jam sekarang, dengan jeda, dan ikuti cara kerjaku kalau tertulis di get_context, (3) kalau ada yang bentrok atau tidak muat, tanyakan dulu mana yang aku dahulukan. Tunjukkan rencananya. Setelah aku setuju, simpan dengan set_day_plan, dan isi task_id untuk langkah yang berasal dari tugas.'
    : 'Use the beRuang connector. Help me plan today. First read get_today and get_context. Then: (1) pick at most 3 priorities and explain why, (2) lay out realistic blocks of time from now on, with breaks, and follow how I work if get_context says so, (3) if things clash or don’t fit, ask me first what goes before what. Show me the plan. After I agree, save it with set_day_plan, with the task_id for each step that comes from a task.';
}

export function nowPrompt(lang: Lang): string {
  return lang === 'id'
    ? 'Pakai get_today, dan get_day_plan kalau hari ini sudah ada rencananya, lalu sarankan SATU hal yang paling layak aku kerjakan sekarang dan alasannya, plus langkah pertama yang bisa langsung dimulai.'
    : 'Use get_today, and get_day_plan if today already has a plan, then suggest the ONE thing most worth doing now and why, plus a first step I can start right away.';
}

export function weekPrompt(lang: Lang): string {
  return lang === 'id'
    ? 'Pakai connector beRuang. Bantu aku melihat kembali minggu ini. Baca get_week. Tulis singkat: (1) apa yang selesai, (2) apa yang macet dan kemungkinan sebabnya, (3) mana yang sebaiknya dibatalkan atau dijadwal ulang, (4) 3 fokus untuk minggu depan. Tanyakan pendapatku dulu, dan jangan mengubah apa pun sebelum aku setuju. Setelah itu ubah tanggal tugas yang kita sepakati dengan update_task, dan simpan ringkasannya sebagai pikiran dengan create_thought. Tanyakan ruangnya kalau belum jelas.'
    : 'Use the beRuang connector. Help me look back at this week. Read get_week. Write briefly: (1) what got done, (2) what is stuck and the likely reason, (3) what should be dropped or rescheduled, (4) 3 things to focus on next week. Ask what I think first, and change nothing before I agree. After that, change the dates we agreed on with update_task, and save the summary as a thought with create_thought. Ask me for the space if it isn’t clear.';
}

/* Only behind buttons in the app */

export function spacePrompt(space: { id: string; name: string }, lang: Lang): string {
  const name = oneLine(space.name);
  return lang === 'id'
    ? `Pakai connector beRuang. Aku mau tanya tentang ruang "${name}" (space_id: ${space.id}). Baca briefnya dengan get_context, lalu tugas dan pikirannya dengan list_tasks dan list_thoughts. Ringkas keadaannya dalam 3 sampai 5 baris, lalu tunggu pertanyaanku.`
    : `Use the beRuang connector. I have questions about the space "${name}" (space_id: ${space.id}). Read its brief with get_context, then its tasks and thoughts with list_tasks and list_thoughts. Sum up where it stands in 3 to 5 lines, then wait for my question.`;
}

export function ideaPrompt(thought: Named, lang: Lang): string {
  const title = oneLine(thought.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Bantu aku mengembangkan ide "${title}" (thought_id: ${thought.id}). Baca dulu dengan get_thought. Lalu: (1) inti idenya dalam satu kalimat, (2) tiga arah yang bisa diambil dan bedanya, (3) bagian yang masih lemah atau belum terjawab, (4) satu langkah kecil untuk mencobanya. Bahas dulu bersamaku. Kalau aku setuju, tambahkan hasilnya ke pikiran itu dengan append_to_thought.`
    : `Use the beRuang connector. Help me develop the idea "${title}" (thought_id: ${thought.id}). Read it first with get_thought. Then: (1) the core of the idea in one sentence, (2) three directions it could take and how they differ, (3) what is still weak or unanswered, (4) one small step to try it out. Talk it through with me first. If I agree, add the result to that thought with append_to_thought.`;
}

export function ideaTasksPrompt(thought: Named, lang: Lang): string {
  const title = oneLine(thought.title);
  return lang === 'id'
    ? `Pakai connector beRuang. Jadikan pikiran "${title}" (thought_id: ${thought.id}) tugas yang jelas. Baca dulu dengan get_thought. Buat sesedikit mungkin tugas: judul diawali kata kerja, sub-tugas kalau perlu, dan tenggat hanya kalau disebut di sana. Tunjukkan daftarnya dulu. Setelah aku setuju, buat dengan create_tasks di ruang yang sama dengan pikiran itu.`
    : `Use the beRuang connector. Turn the thought "${title}" (thought_id: ${thought.id}) into clear tasks. Read it first with get_thought. Make as few tasks as possible: titles that start with a verb, sub-tasks where they help, and a due date only if one is given there. Show me the list first. After I agree, make them with create_tasks in the same space as that thought.`;
}

export function boardPrompt(space: { id: string; name: string }, lang: Lang): string {
  const name = oneLine(space.name);
  return lang === 'id'
    ? `Pakai connector beRuang. Analisis moodboard di ruang "${name}" (space_id: ${space.id}). Baca kartunya dengan list_board dan lihat gambarnya dengan get_file. Jelaskan: (1) kesan dan gaya yang berulang, (2) warna yang dominan, dengan kode warnanya, (3) bentuk dan tipografi, (4) yang tidak cocok dengan yang lain atau masih kurang. Tutup dengan arah desain dalam 5 baris yang bisa langsung aku pakai. Kalau aku setuju, simpan arah itu sebagai pikiran dengan create_thought.`
    : `Use the beRuang connector. Analyse the moodboard of the space "${name}" (space_id: ${space.id}). Read its cards with list_board and look at the pictures with get_file. Describe: (1) the mood and style that keep coming back, (2) the main colors, with their codes, (3) shapes and typography, (4) what doesn’t fit the rest or is still missing. End with a design direction in 5 lines that I can use right away. If I agree, save that direction as a thought with create_thought.`;
}
