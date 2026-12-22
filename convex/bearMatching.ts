/**
 * Pure item-matching, scoring, multiplicity detection, and quiz-intent routing
 * for Bear AI Actions (no Convex imports so it runs under both Convex and node:test).
 */

export type BearLanguage = 'en' | 'id';
export type Multiplicity = 'one' | 'many';

export interface MatchableItem {
  id: string;
  spaceId: string;
  spaceName?: string;
  title?: string;
  body?: string;
  passage?: string;
  sourceTitle?: string;
  sourceAuthor?: string;
  tags?: string[];
  timestamp?: number;
}

export interface ScoredMatch<T> {
  item: T;
  score: number;
  titleScore: number;
}

export const MIN_MATCH_SCORE = 30;
export const AMBIGUITY_MARGIN = 15;

/** Strips `[[Title]]` wiki-link brackets for clean display and matching. */
export function stripWikiLinks(text: string): string {
  if (!text || !text.includes('[[')) return text ?? '';
  return text.replace(/\[\[([^\[\]\r\n]+)\]\]/g, (_, inner: string) => inner.trim());
}

/** Extracts the first non-empty headline line from a note body (stripping checkbox/bullet prefixes). */
export function extractHeadline(body?: string): string {
  if (!body) return '';
  for (const rawLine of body.split(/\r?\n/)) {
    const cleaned = stripWikiLinks(rawLine)
      .replace(/^\s*(?:[-*•]\s+)?(?:\[[ xX]?\]\s+)?/, '')
      .trim();
    if (cleaned) return cleaned;
  }
  return '';
}

/** Normalizes a title/query for exact case-insensitive trimmed comparison (stripping outer quotes & wiki brackets). */
export function normalizeExactTitle(raw: string): string {
  let s = stripWikiLinks(raw ?? '').trim();
  while (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith('“') && s.endsWith('”')) ||
      (s.startsWith("'") && s.endsWith("'")) ||
      (s.startsWith('‘') && s.endsWith('’')))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s.replace(/\s+/g, ' ').toLowerCase();
}

/** Extracts quoted title strings (e.g. `"Dieter Rams"` or `“Dieter Rams”`) from a user prompt. */
export function extractQuotedTitles(message?: string): string[] {
  if (!message) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const cleaned = raw.trim();
    const key = cleaned.toLowerCase();
    if (cleaned.length >= 2 && !seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  };
  for (const m of message.matchAll(/["“]([^"”\r\n]{2,120})["”]/g)) push(m[1]);
  for (const m of message.matchAll(/(?:^|[\s(])['‘]([^'’\r\n]{2,120})['’](?=$|[\s).,?!;:])/g)) push(m[1]);
  return out;
}

/** Normalizes text for case-insensitive matching. */
export function normalizeText(text: string): string {
  return stripWikiLinks(text ?? '')
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}#]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits text into lowercase Unicode word tokens (without leading #). */
export function tokenize(text: string): string[] {
  const matches = stripWikiLinks(text ?? '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  return matches ?? [];
}

/** Extracts inline #tags from free text. */
export function extractInlineHashtags(text: string): string[] {
  if (!text || !text.includes('#')) return [];
  const out: string[] = [];
  const re = /(?:^|[\s(])#([\p{L}][\p{L}\p{N}_-]{0,38})/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const tag = m[1].toLowerCase();
    if (!/^[0-9a-f]{6}$/.test(tag) || !/\d/.test(tag)) out.push(tag);
  }
  return out;
}

const LEADING_ARTICLES = new Set(['a', 'an', 'the', 'my', 'our', 'your', 'this', 'that', 'these', 'those', 'one', 'satu', 'sebuah']);

const QUERY_FILLER_WORDS = new Set([
  // English filler / entity type words (keep single-letter identifiers like "A" in "Rams A")
  'my', 'the', 'an', 'this', 'that', 'these', 'those', 'our', 'your',
  'note', 'notes', 'thought', 'thoughts', 'card', 'cards', 'checklist', 'checklists',
  'list', 'lists', 'task', 'tasks', 'todo', 'todos', 'item', 'items', 'quote', 'quotes',
  'about', 'on', 'for', 'of', 'with', 'in', 'to', 'from', 'into', 'space', 'board', 'canvas',
  'all', 'every', 'some', 'one', 'last', 'recent', 'latest',
  // Indonesian filler / entity type words
  'saya', 'aku', 'ku', 'milikku', 'punyaku', 'ini', 'itu', 'yang', 'di', 'ke', 'dari',
  'tentang', 'soal', 'mengenai', 'untuk', 'pada', 'dengan', 'jadi', 'menjadi',
  'catatan', 'catatanku', 'pikiran', 'pikiranku', 'kartu', 'daftar', 'centang', 'ceklis',
  'tugas', 'tugasku', 'item', 'ruang', 'papan', 'kanvas', 'kutipan',
  'semua', 'seluruh', 'beberapa', 'satu', 'sebuah', 'terakhir', 'terbaru',
]);

/**
 * Extracts meaningful search tokens from a query, removing generic filler words
 * like "my", "note", "checklist", "catatan", "daftar" when content tokens remain,
 * while preserving trailing single-letter identifiers such as "A" in "Rams A".
 */
export function extractQueryTokens(query: string): string[] {
  const all = tokenize(query);
  if (!all.length) return [];
  const core = all.filter((w, idx) => {
    if (idx === 0 && LEADING_ARTICLES.has(w)) return false;
    return !QUERY_FILLER_WORDS.has(w);
  });
  return core.length ? core : all;
}

/** Returns true when the query contains at least one non-filler content token. */
export function hasContentQueryTokens(query: string): boolean {
  const all = tokenize(query);
  if (!all.length) return false;
  return all.some((w, idx) => !(idx === 0 && LEADING_ARTICLES.has(w)) && !QUERY_FILLER_WORDS.has(w));
}
/** Bounded Levenshtein distance (returns maxDist + 1 early when exceeded). */
export function levenshtein(a: string, b: string, maxDist = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[n];
}

/** Returns token similarity in [0, 1] supporting exact, prefix, and small typos. */
function tokenMatchStrength(queryTok: string, targetTok: string): number {
  if (!queryTok || !targetTok) return 0;
  if (queryTok === targetTok) return 1;
  // Prefix match for words >= 3 chars (e.g. "pack" -> "packing", "ram" -> "rams")
  if (queryTok.length >= 3 && targetTok.startsWith(queryTok)) {
    return 0.85;
  }
  if (targetTok.length >= 3 && queryTok.startsWith(targetTok) && queryTok.length - targetTok.length <= 3) {
    return 0.8;
  }
  // Fuzzy edit distance for words >= 4 chars
  if (queryTok.length >= 4 && targetTok.length >= 4) {
    const maxDist = queryTok.length >= 7 ? 2 : 1;
    const dist = levenshtein(queryTok, targetTok, maxDist);
    if (dist <= maxDist) {
      return dist === 1 ? 0.78 : 0.68;
    }
  }
  return 0;
}

function bestTokenScore(queryTok: string, targetTokens: string[]): number {
  let best = 0;
  for (const t of targetTokens) {
    const s = tokenMatchStrength(queryTok, t);
    if (s > best) best = s;
    if (best === 1) return 1;
  }
  return best;
}

function hasWordBoundaryPhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(haystack);
}

/**
 * Scores how well an item matches a query across title, tags, author/source, and body.
 * Returns 0 when there is no genuine match (below MIN_MATCH_SCORE).
 */
export function scoreItem(item: MatchableItem, rawQuery: string): { score: number; titleScore: number } {
  const qNorm = normalizeText(rawQuery);
  if (!qNorm) return { score: 0, titleScore: 0 };

  const qTokens = extractQueryTokens(rawQuery);
  if (!qTokens.length) return { score: 0, titleScore: 0 };
  const corePhrase = qTokens.join(' ');

  const explicitTitle = stripWikiLinks(item.title ?? '').trim();
  const headlineTitle = explicitTitle ? '' : extractHeadline(item.body);
  const titleSource = explicitTitle || headlineTitle;
  const titleNorm = normalizeText(titleSource);
  const titleTokens = tokenize(titleSource);

  const explicitTags = (item.tags ?? []).map((t) => normalizeText(t)).filter(Boolean);
  const inlineTags = extractInlineHashtags(item.body ?? '');
  const allTags = [...new Set([...explicitTags, ...inlineTags])];
  const tagTokens = allTags.flatMap((t) => tokenize(t));

  const sourceText = [item.sourceAuthor ?? '', item.sourceTitle ?? ''].filter(Boolean).join(' ');
  const sourceNorm = normalizeText(sourceText);
  const sourceTokens = tokenize(sourceText);

  const bodyText = [item.body ?? '', item.passage ?? ''].filter(Boolean).join(' ');
  const bodyNorm = normalizeText(bodyText);
  const bodyTokens = tokenize(bodyText);

  // 1. Title score (explicit title gets 100 on exact match; first-line headline gets 96)
  let titleScore = 0;
  if (titleNorm) {
    if (titleNorm === qNorm || titleNorm === corePhrase) {
      titleScore = explicitTitle ? 100 : 96;
    } else if (titleNorm.startsWith(corePhrase + ' ') || titleNorm.startsWith(qNorm + ' ')) {
      titleScore = explicitTitle ? 88 : 84;
    } else if (hasWordBoundaryPhrase(titleNorm, corePhrase)) {
      titleScore = explicitTitle ? 82 : 78;
    } else if (corePhrase.length >= 3 && titleNorm.includes(corePhrase)) {
      titleScore = explicitTitle ? 74 : 70;
    } else if (titleTokens.length) {
      const strengths = qTokens.map((qt) => bestTokenScore(qt, titleTokens));
      const matched = strengths.filter((s) => s > 0).length;
      const avg = strengths.reduce((a, b) => a + b, 0) / qTokens.length;
      if (matched === qTokens.length) {
        titleScore = Math.round((explicitTitle ? 58 : 54) + avg * 14);
      } else if (qTokens.length >= 2 && matched > 0) {
        // Partial token match in title alone — combine with body/source below before accepting
        titleScore = Math.round((matched / qTokens.length) * avg * 42);
      }
    }
  }

  // 2. Tag score
  let tagScore = 0;
  if (allTags.length) {
    const joinedNoSpace = qTokens.join('');
    if (allTags.some((t) => t === qNorm || t === corePhrase || t === joinedNoSpace)) {
      tagScore = 78;
    } else {
      const strengths = qTokens.map((qt) => bestTokenScore(qt, tagTokens));
      const matched = strengths.filter((s) => s > 0).length;
      if (matched === qTokens.length) {
        tagScore = Math.round(56 + (strengths.reduce((a, b) => a + b, 0) / qTokens.length) * 14);
      }
    }
  }

  // 3. Source / Author score (important for quotes like Dieter Rams)
  let sourceScore = 0;
  if (sourceNorm) {
    if (sourceNorm === qNorm || sourceNorm === corePhrase) {
      sourceScore = 86;
    } else if (hasWordBoundaryPhrase(sourceNorm, corePhrase)) {
      sourceScore = 76;
    } else if (sourceTokens.length) {
      const strengths = qTokens.map((qt) => bestTokenScore(qt, sourceTokens));
      if (strengths.every((s) => s > 0)) {
        sourceScore = Math.round(54 + (strengths.reduce((a, b) => a + b, 0) / qTokens.length) * 14);
      }
    }
  }

  // 4. Body / Passage score
  let bodyScore = 0;
  if (bodyNorm) {
    if (hasWordBoundaryPhrase(bodyNorm, corePhrase)) {
      bodyScore = 48;
    } else if (corePhrase.length >= 4 && bodyNorm.includes(corePhrase)) {
      bodyScore = 40;
    } else if (bodyTokens.length) {
      const strengths = qTokens.map((qt) => bestTokenScore(qt, bodyTokens));
      if (strengths.every((s) => s > 0)) {
        const avg = strengths.reduce((a, b) => a + b, 0) / qTokens.length;
        bodyScore = Math.round(28 + avg * 10); // 34..38
      }
    }
  }

  // 5. Combined across all fields (e.g., title has "Rams A", body has "Dieter Rams designed radios")
  let combinedScore = Math.max(titleScore, tagScore, sourceScore, bodyScore);
  if (titleScore > 0 && (bodyScore >= 30 || sourceScore >= 50 || tagScore >= 50)) {
    combinedScore = Math.min(95, Math.max(combinedScore, Math.max(bodyScore, sourceScore, tagScore) + Math.round(titleScore * 0.6)));
  } else if (combinedScore < MIN_MATCH_SCORE && qTokens.length >= 2) {
    // Check if every query token appears across the combined fields (title + tags + source + body)
    const allTokens = [...titleTokens, ...tagTokens, ...sourceTokens, ...bodyTokens];
    const strengths = qTokens.map((qt) => bestTokenScore(qt, allTokens));
    if (strengths.every((s) => s > 0)) {
      const avg = strengths.reduce((a, b) => a + b, 0) / qTokens.length;
      combinedScore = Math.round(26 + avg * 12); // 33..38
    }
  }

  // Reject partial matches that missed required tokens of a multi-word query
  if (combinedScore < MIN_MATCH_SCORE) {
    return { score: 0, titleScore: 0 };
  }
  return { score: combinedScore, titleScore };
}

/**
 * Checks whether a note/card/question matches a Recall topic across text AND tags.
 */
export function matchesTopic(textParts: string[], tags: string[], topic: string): boolean {
  const qNorm = normalizeText(topic);
  if (!qNorm || qNorm === '*') return true;
  const { score } = scoreItem(
    { id: '', spaceId: '', title: textParts[0] ?? '', body: textParts.slice(1).join(' '), tags },
    topic
  );
  return score >= MIN_MATCH_SCORE;
}

/**
 * Detects whether a user's request targets a single item ('one') or multiple ('many')
 * in both English and Indonesian.
 */
export function detectMultiplicity(
  message?: string,
  callTarget?: string,
  limit?: number
): Multiplicity {
  if (limit !== undefined) return limit === 1 ? 'one' : 'many';
  const text = (message ?? '').trim();
  if (text) {
    // Explicit plural signals (EN + ID) take priority
    if (
      /\b(notes|thoughts|cards|items|checklists|lists|tasks|todos|quotes|all|every|several|both|multiple|last\s+\d+|recent\s+\d+|\d+\s+(?:notes|thoughts|cards|items|tasks|catatan|pikiran|kartu|item|tugas))\b/i.test(text) ||
      /\b(semua|seluruh|beberapa|banyak|catatan-catatan|pikiran-pikiran|kartu-kartu|tugas-tugas|terakhir)\b/i.test(text)
    ) {
      return 'many';
    }

    // Explicit singular signals or a quoted title (EN + ID)
    if (
      /\b(my|the|this|that|a|an|one)\s+(?:[\p{L}\p{N}'’-]+\s+){0,5}?(note|thought|card|checklist|list|task|todo|item|quote)\b/iu.test(text) ||
      /\b(satu|sebuah)\s+(?:catatan|pikiran|kartu|daftar|tugas|kutipan)\b/i.test(text) ||
      /\b(catatanku|pikiranku|tugasku|daftar\s+centangku|checklistku)\b/i.test(text) ||
      /\bcatatan\s+(?:[\p{L}\p{N}'’-]+\s+){1,4}?(saya|ku|milikku|punyaku)\b/iu.test(text) ||
      extractQuotedTitles(text).length > 0
    ) {
      return 'one';
    }
  }

  if (callTarget === 'one' || callTarget === 'many') return callTarget;
  return 'many';
}

/**
 * True only when the user explicitly asked for all/recent/last-N/today items
 * so Gemini can't silently pass query="*" for a specific topic request.
 */
export function isExplicitWildcardRequest(message?: string): boolean {
  const text = (message ?? '').trim();
  if (!text) return true;
  return /\b(all|every|everything|recent|latest|last\s+\d+|today|this\s+space|this\s+checklist|what\s+did\s+i\s+save|semua|seluruh|terbaru|terakhir|hari\s+ini|ruang\s+ini|daftar\s+ini|apa\s+saja)\b/i.test(text);
}

/**
 * Fallback topic extractor when Gemini mistakenly emits query="*" for a specific request
 * such as "Move my Dieter Rams note to Ideas".
 */
export function extractFallbackTopicFromMessage(message: string): string | null {
  const cleaned = message
    .replace(/\b(move|tag|add|remove|find|search|quiz|test|turn|convert|make|create|update|put|send|show|into|to|from|on|about|for|with|and|or|please|bear|me|my|the|a|an|this|that|notes?|thoughts?|cards?|checklists?|lists?|tasks?|todos?|items?|boards?|spaces?|pindahkan|beri|tambah(?:kan)?|hapus|cari|kuis(?:in)?|tanya(?:in)?|uji|ubah|jadikan|buat(?:kan)?|ke|di|dari|tentang|soal|mengenai|pada|untuk|jadi|menjadi|catatan(?:ku)?|pikiran(?:ku)?|kartu|daftar|centang|ceklis|tugas(?:ku)?|papan|ruang|aku|saya|tolong)\b/gi, ' ')
    .replace(/#[\p{L}\p{N}_-]+/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

/**
 * Detects quiz/test/kuis/tanya aku requests in EN and ID and extracts any topic.
 */
export function detectQuizRequest(message: string): { isQuiz: boolean; topic?: string } {
  const text = (message ?? '').trim();
  if (!text) return { isQuiz: false };
  const patterns: RegExp[] = [
    /^(?:please\s+)?(?:quiz|test|recall)\s+me(?:\s+(?:on|about|over|for)\s+(.+))?$/i,
    /^(?:start\s+(?:a\s+)?)?(?:quiz|recall)(?:\s+(?:on|about|for)\s+(.+))?$/i,
    /^(?:tolong\s+)?(?:kuis(?:in)?|tanya(?:in)?|uji)\s+(?:aku|saya)(?:\s+(?:tentang|soal|mengenai|di|pada|untuk)\s+(.+))?$/i,
    /^(?:mulai\s+)?(?:kuis|ingat\s+lagi)(?:\s+(?:tentang|soal|mengenai|di|pada|untuk)\s+(.+))?$/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (!m) continue;
    let topic: string | undefined = m[1]?.replace(/[?!.\s]+$/g, '').trim();
    if (topic && /^(this\s+space|my\s+notes|everything|all|ruang\s+ini|catatanku|semua)$/i.test(topic)) {
      topic = undefined;
    }
    if (topic) {
      topic = topic
        .replace(/^(?:my|the)\s+/i, '')
        .replace(/\s+(?:notes?|thoughts?|space)$/i, '')
        .replace(/^(?:catatan|pikiran|ruang)\s+/i, '')
        .trim();
    }
    return { isQuiz: true, topic: topic || undefined };
  }
  return { isQuiz: false };
}

/** Generic view/place words that refer to the current space unless a space literally has that name. */
export function isGenericBoardAlias(name: string): boolean {
  const n = normalizeText(name);
  return [
    'board', 'the board', 'my board', 'this board', 'canvas', 'the canvas', 'current', 'this space', 'my space',
    'papan', 'papan ini', 'kanvas', 'kanvas ini', 'ruang ini', 'ruang sekarang',
  ].includes(n);
}

export type CandidateResolution<T> =
  | { status: 'ok'; items: T[]; scored: ScoredMatch<T>[] }
  | { status: 'ambiguous'; candidates: ScoredMatch<T>[] }
  | { status: 'none' };

/**
 * Finds items whose explicit title (or first-line headline when title is unset)
 * matches the target string exactly (case-insensitive, trimmed, ignoring [[...]] and outer quotes).
 */
function findExactTitleMatches<T extends MatchableItem>(items: T[], rawTarget: string): T[] {
  const target = normalizeExactTitle(rawTarget);
  if (!target) return [];
  const exactExplicit = items.filter((item) => {
    const t = item.title?.trim();
    return Boolean(t) && normalizeExactTitle(t!) === target;
  });
  if (exactExplicit.length) return exactExplicit;
  return items.filter((item) => {
    if (item.title?.trim()) return false;
    const h = extractHeadline(item.body);
    return Boolean(h) && normalizeExactTitle(h) === target;
  });
}

/**
 * Resolves matching items using exact-title priority first, then weighted relevance scoring,
 * a minimum threshold, singular-vs-plural handling, and ambiguity detection.
 */
export function resolveCandidates<T extends MatchableItem>(
  items: T[],
  query: string,
  opts: {
    mode: Multiplicity;
    limit?: number;
    selectedId?: string;
    preferredSpaceId?: string;
    quotedTitles?: string[];
    preferExactTitle?: boolean;
  }
): CandidateResolution<T> {
  if (query.trim() === '*') {
    if (opts.mode === 'one' && opts.selectedId) {
      const sel = items.find((i) => i.id === opts.selectedId);
      if (sel) return { status: 'ok', items: [sel], scored: [{ item: sel, score: 100, titleScore: 100 }] };
    }
    const sorted = [...items].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    if (!sorted.length) return { status: 'none' };
    if (opts.mode === 'one') {
      if (sorted.length === 1) return { status: 'ok', items: [sorted[0]], scored: [{ item: sorted[0], score: 100, titleScore: 100 }] };
      return {
        status: 'ambiguous',
        candidates: sorted.slice(0, 5).map((item) => ({ item, score: 50, titleScore: 50 })),
      };
    }
    const sliced = opts.limit ? sorted.slice(0, opts.limit) : sorted;
    return { status: 'ok', items: sliced, scored: sliced.map((item) => ({ item, score: 50, titleScore: 50 })) };
  }

  // Exact title always wins when targeting a single item or when the user quoted a title.
  const quoted = opts.quotedTitles ?? [];
  const shouldPreferExact = opts.mode === 'one' || Boolean(opts.preferExactTitle) || quoted.length > 0;
  if (shouldPreferExact) {
    let exact = findExactTitleMatches(items, query);
    if (!exact.length && quoted.length) {
      for (const q of quoted) {
        const hit = findExactTitleMatches(items, q);
        if (hit.length) {
          exact = hit;
          break;
        }
      }
    }
    if (exact.length === 1) {
      return { status: 'ok', items: [exact[0]], scored: [{ item: exact[0], score: 100, titleScore: 100 }] };
    }
    if (exact.length > 1) {
      if (opts.mode === 'many') {
        const limited = opts.limit ? exact.slice(0, opts.limit) : exact;
        return {
          status: 'ok',
          items: limited,
          scored: limited.map((item) => ({ item, score: 100, titleScore: 100 })),
        };
      }
      if (opts.preferredSpaceId) {
        const inPreferred = exact.filter((i) => i.spaceId === opts.preferredSpaceId);
        if (inPreferred.length === 1) {
          return {
            status: 'ok',
            items: [inPreferred[0]],
            scored: [{ item: inPreferred[0], score: 100, titleScore: 100 }],
          };
        }
      }
      return {
        status: 'ambiguous',
        candidates: exact.slice(0, 5).map((item) => ({ item, score: 100, titleScore: 100 })),
      };
    }
  }

  const scored: ScoredMatch<T>[] = [];
  for (const item of items) {
    const { score, titleScore } = scoreItem(item, query);
    if (score >= MIN_MATCH_SCORE) {
      scored.push({ item, score, titleScore });
    }
  }
  if (!scored.length) return { status: 'none' };

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (opts.preferredSpaceId) {
      const aPref = a.item.spaceId === opts.preferredSpaceId ? 1 : 0;
      const bPref = b.item.spaceId === opts.preferredSpaceId ? 1 : 0;
      if (bPref !== aPref) return bPref - aPref;
    }
    return (b.item.timestamp ?? 0) - (a.item.timestamp ?? 0);
  });

  if (opts.mode === 'one') {
    if (scored.length === 1) {
      return { status: 'ok', items: [scored[0].item], scored: [scored[0]] };
    }
    const top = scored[0];
    const second = scored[1];
    // Clear winner if score gap >= AMBIGUITY_MARGIN (e.g. exact title match 100 vs body mention 48)
    if (top.score - second.score >= AMBIGUITY_MARGIN) {
      return { status: 'ok', items: [top.item], scored: [top] };
    }
    // If one is an exact title match and another is not, prefer exact
    if (top.titleScore >= 96 && second.titleScore < 96) {
      return { status: 'ok', items: [top.item], scored: [top] };
    }
    // Close scores -> ask one short clarifying question
    const close = scored.filter((c) => top.score - c.score < AMBIGUITY_MARGIN).slice(0, 5);
    return { status: 'ambiguous', candidates: close };
  }

  // Plural mode: keep all real matches above threshold.
  // If top score is a very strong match (>= 80) and some weak partial matches (< 36) exist, drop the noise.
  const topScore = scored[0].score;
  const filtered = topScore >= 80 ? scored.filter((c) => c.score >= 36) : scored;
  const limited = opts.limit ? filtered.slice(0, opts.limit) : filtered;
  return { status: 'ok', items: limited.map((c) => c.item), scored: limited };
}

/** The words that carry a title's meaning, in a fixed order: "Finish the report" and "finish report" are the same. */
function titleKey(title: string): string {
  return extractQueryTokens(title).sort().join(' ');
}

/** "a new task", "another one", "tugas baru": the user wants a second task even if one has the same name. */
const WANTS_NEW = /\b(new|another|baru|lagi)\b/i;
/** "add a task", "buat tugas", but not "add a due date to ...". */
const ADDS_TASK = /\b(?:add|create|make|buat(?:kan|in)?|tambah(?:kan|in)?|bikin(?:kan|in)?)\b(?!\s+(?:an?\s+|the\s+)?(?:due|deadline|date|tenggat|tanggal|batas))/i;
/** Below this a task only shares a few words with the request. */
const SAME_TASK_SCORE = 70;

/**
 * Finds the open task that a "schedule X for Friday" request is about, so the
 * Bear proposes a new date for it and doesn't make a second one.
 *
 * When the user asks to add a task, only the same title counts as the same task.
 */
export function findTaskToSchedule<T extends MatchableItem>(
  openTasks: T[],
  title: string,
  message: string | undefined,
  opts: { selectedId?: string; preferredSpaceId?: string } = {}
): CandidateResolution<T> {
  const text = message ?? '';
  const key = titleKey(title);
  // A quoted title can hold any word, so it doesn't count as a wish for a new task.
  const wish = text.replace(/["“][^"”\r\n]*["”]/g, ' ');
  const wishWords = tokenize(title).reduce((rest, word) => rest.replace(new RegExp('\\b' + word + '\\b', 'i'), ' '), wish);
  if (!key || WANTS_NEW.test(wishWords)) return { status: 'none' };
  const same = openTasks.filter((task) => titleKey(task.title ?? '') === key);
  const pool = same.length || ADDS_TASK.test(wishWords)
    ? same
    : openTasks.filter((task) => scoreItem(task, title).titleScore >= SAME_TASK_SCORE);
  return resolveCandidates(pool, title, { ...opts, mode: 'one' });
}

/**
 * Common EN + ID concept clusters for loose checklist descriptions
 * (e.g. "packing checklist" -> checklist "Passport · Charger" tagged #travel).
 */
const CHECKLIST_CONCEPT_CLUSTERS: readonly string[][] = [
  ['pack', 'packing', 'travel', 'trip', 'vacation', 'holiday', 'flight', 'airport', 'hotel', 'luggage', 'suitcase', 'bag', 'passport', 'charger', 'adapter', 'ticket', 'visa', 'clothes', 'toiletries', 'toothbrush', 'liburan', 'perjalanan', 'wisata', 'koper', 'bawaan', 'paspor', 'tiket', 'pesawat', 'baju'],
  ['grocery', 'groceries', 'shop', 'shopping', 'market', 'supermarket', 'buy', 'food', 'milk', 'bread', 'eggs', 'coffee', 'fruit', 'vegetables', 'snack', 'pantry', 'belanja', 'belanjaan', 'pasar', 'beli', 'makanan', 'sayur', 'buah', 'susu', 'roti', 'telur'],
  ['launch', 'release', 'deploy', 'ship', 'publish', 'product', 'beta', 'qa', 'test', 'announce', 'press', 'marketing', 'rollout', 'rilis', 'peluncuran', 'proyek', 'tayang', 'uji'],
  ['meeting', 'agenda', 'standup', 'sync', 'call', 'client', 'sprint', 'review', 'prep', 'rapat', 'diskusi', 'klien', 'kerja', 'kantor'],
  ['morning', 'night', 'evening', 'daily', 'routine', 'habit', 'workout', 'gym', 'exercise', 'run', 'stretch', 'meditate', 'pagi', 'malam', 'harian', 'rutin', 'rutinitas', 'olahraga', 'lari'],
  ['clean', 'cleaning', 'chore', 'chores', 'house', 'home', 'apartment', 'room', 'laundry', 'dishes', 'move', 'moving', 'bersih', 'rumah', 'kamar', 'cuci', 'pindahan'],
  ['study', 'exam', 'quiz', 'homework', 'assignment', 'class', 'course', 'lecture', 'read', 'reading', 'book', 'books', 'belajar', 'ujian', 'kuliah', 'baca', 'buku'],
  ['party', 'event', 'wedding', 'birthday', 'guest', 'guests', 'invite', 'cake', 'venue', 'acara', 'pesta', 'nikah', 'ulang', 'tamu', 'undangan'],
  ['doctor', 'clinic', 'hospital', 'medicine', 'vitamin', 'pharmacy', 'dentist', 'health', 'dokter', 'obat', 'apotek', 'kesehatan'],
  ['bill', 'bills', 'tax', 'taxes', 'budget', 'pay', 'payment', 'rent', 'invoice', 'finance', 'tagihan', 'pajak', 'bayar', 'anggaran', 'keuangan'],
];

function clusterMatchesToken(tok: string, cluster: readonly string[]): boolean {
  return cluster.some((w) => tokenMatchStrength(tok, w) >= 0.85);
}

/**
 * Resolves a checklist by exact title first, then direct title/tag/items match,
 * then loose conceptual overlap across title, checklist items, and tags.
 */
export function resolveChecklistCandidates<T extends MatchableItem>(
  items: T[],
  query: string,
  opts: { selectedId?: string; preferredSpaceId?: string; quotedTitles?: string[] }
): CandidateResolution<T> {
  if (!items.length) return { status: 'none' };

  // 1. Exact title + direct token/fuzzy match
  const direct = resolveCandidates(items, query, {
    mode: 'one',
    selectedId: opts.selectedId,
    preferredSpaceId: opts.preferredSpaceId,
    quotedTitles: opts.quotedTitles,
    preferExactTitle: true,
  });
  if (direct.status !== 'none') return direct;

  // 2. Generic description like "my checklist" / "daftar centang" (only filler words)
  if (!hasContentQueryTokens(query)) {
    const inSpace = opts.preferredSpaceId
      ? items.filter((i) => i.spaceId === opts.preferredSpaceId)
      : items;
    const pool = inSpace.length ? inSpace : items;
    if (pool.length === 1) {
      return { status: 'ok', items: [pool[0]], scored: [{ item: pool[0], score: 60, titleScore: 0 }] };
    }
    return {
      status: 'ambiguous',
      candidates: pool.slice(0, 5).map((item) => ({ item, score: 50, titleScore: 0 })),
    };
  }

  // 3. Semantic / concept overlap across checklist title, items, and tags
  const qTokens = extractQueryTokens(query);
  const activeClusters = CHECKLIST_CONCEPT_CLUSTERS.filter((cluster) =>
    qTokens.some((qt) => clusterMatchesToken(qt, cluster))
  );
  if (!activeClusters.length) return { status: 'none' };

  const scored: ScoredMatch<T>[] = [];
  for (const item of items) {
    const titleToks = tokenize(item.title ?? '');
    const explicitTags = (item.tags ?? []).map((t) => normalizeText(t)).filter(Boolean);
    const inlineTags = extractInlineHashtags(item.body ?? '');
    const tagToks = [...new Set([...explicitTags, ...inlineTags])].flatMap((t) => tokenize(t));
    const bodyToks = tokenize(item.body ?? '');

    let bestClusterScore = 0;
    for (const cluster of activeClusters) {
      const titleHits = new Set(titleToks.filter((t) => clusterMatchesToken(t, cluster))).size;
      const tagHits = new Set(tagToks.filter((t) => clusterMatchesToken(t, cluster))).size;
      const bodyHits = new Set(bodyToks.filter((t) => clusterMatchesToken(t, cluster))).size;
      const score = Math.min(80, tagHits * 34 + titleHits * 26 + Math.min(3, bodyHits) * 18);
      if (score > bestClusterScore) bestClusterScore = score;
    }
    if (bestClusterScore >= 26) {
      scored.push({ item, score: bestClusterScore, titleScore: 0 });
    }
  }

  if (!scored.length) return { status: 'none' };
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (opts.preferredSpaceId) {
      const aPref = a.item.spaceId === opts.preferredSpaceId ? 1 : 0;
      const bPref = b.item.spaceId === opts.preferredSpaceId ? 1 : 0;
      if (bPref !== aPref) return bPref - aPref;
    }
    return (b.item.timestamp ?? 0) - (a.item.timestamp ?? 0);
  });

  if (scored.length === 1 || scored[0].score - scored[1].score >= AMBIGUITY_MARGIN) {
    return { status: 'ok', items: [scored[0].item], scored: [scored[0]] };
  }
  const close = scored.filter((c) => scored[0].score - c.score < AMBIGUITY_MARGIN).slice(0, 5);
  return { status: 'ambiguous', candidates: close };
}

export interface SpaceCandidate {
  clientId: string;
  name: string;
  ownerId?: string;
}

export type SpaceResolution<S extends SpaceCandidate> =
  | { status: 'ok'; space: S }
  | { status: 'ambiguous'; spaces: S[] }
  | { status: 'none' };

/**
 * Resolves a space by exact, case-insensitive, partial, or fuzzy title match.
 * Falls back to current space for generic view aliases ("board", "papan", "@current")
 * unless a space literally has that name.
 */
export function resolveSpaceMatch<S extends SpaceCandidate>(
  spaces: S[],
  name: string | undefined,
  currentSpaceId?: string
): SpaceResolution<S> {
  const byCurrent = () => {
    if (currentSpaceId) {
      const found = spaces.find((s) => s.clientId === currentSpaceId);
      if (found) return { status: 'ok' as const, space: found };
    }
    if (spaces.length === 1) return { status: 'ok' as const, space: spaces[0] };
    return spaces.length ? { status: 'ambiguous' as const, spaces: spaces.slice(0, 5) } : { status: 'none' as const };
  };

  if (!name || name === '@current') return byCurrent();

  const qNorm = normalizeText(name);
  // 1. Exact case-insensitive match always wins
  const exact = spaces.filter((s) => normalizeText(s.name) === qNorm);
  if (exact.length === 1) return { status: 'ok', space: exact[0] };
  if (exact.length > 1) return { status: 'ambiguous', spaces: exact.slice(0, 5) };

  // 2. Generic alias like "board" / "papan" -> current space
  if (isGenericBoardAlias(name)) return byCurrent();

  // 3. Fuzzy / partial title scoring
  const scored = spaces
    .map((s) => ({ space: s, ...scoreItem({ id: s.clientId, spaceId: s.clientId, title: s.name }, name) }))
    .filter((s) => s.score >= 55)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return { status: 'none' };
  if (scored.length === 1 || scored[0].score - scored[1].score >= AMBIGUITY_MARGIN) {
    return { status: 'ok', space: scored[0].space };
  }
  return {
    status: 'ambiguous',
    spaces: scored.filter((s) => scored[0].score - s.score < AMBIGUITY_MARGIN).slice(0, 5).map((s) => s.space),
  };
}

/** Formats a short clarifying question listing candidate names in plain words (no [[...]], no IDs). */
export function formatClarifyingQuestion(
  entity: 'item' | 'note' | 'checklist' | 'task' | 'space',
  candidates: Array<{ label: string; space?: string }>,
  lang: BearLanguage
): string {
  const distinctSpaces = new Set(candidates.map((c) => c.space).filter(Boolean));
  const showSpace = entity !== 'space' && distinctSpaces.size > 1;
  const names = candidates
    .slice(0, 5)
    .map((c) => {
      const clean = stripWikiLinks(c.label).trim() || (lang === 'id' ? 'Tanpa judul' : 'Untitled');
      return showSpace && c.space ? `"${clean}" (${c.space})` : `"${clean}"`;
    });
  const list =
    names.length <= 2
      ? names.join(lang === 'id' ? ' atau ' : ' or ')
      : `${names.slice(0, -1).join(', ')}${lang === 'id' ? ', atau ' : ', or '}${names[names.length - 1]}`;

  if (lang === 'id') {
    const noun = { item: 'item', note: 'catatan', checklist: 'daftar centang', task: 'tugas', space: 'ruang' }[entity];
    return `${noun.charAt(0).toUpperCase() + noun.slice(1)} mana yang kamu maksud: ${list}?`;
  }
  const noun = { item: 'item', note: 'note', checklist: 'checklist', task: 'task', space: 'space' }[entity];
  return `Which ${noun} did you mean: ${list}?`;
}

/** Formats a short specific "not found" message in EN or ID. */
export function formatNotFoundMessage(
  entity: 'item' | 'note' | 'checklist' | 'task' | 'space',
  query: string | undefined,
  lang: BearLanguage
): string {
  const clean = stripWikiLinks(query ?? '').trim();
  if (lang === 'id') {
    const noun = { item: 'item', note: 'catatan', checklist: 'daftar centang', task: 'tugas', space: 'ruang' }[entity];
    return clean
      ? `Aku tidak menemukan ${noun} yang cocok dengan "${clean}".`
      : `Aku tidak menemukan ${noun} yang cocok.`;
  }
  const noun = { item: 'item', note: 'note', checklist: 'checklist', task: 'task', space: 'space' }[entity];
  return clean
    ? `I couldn't find any ${noun} matching "${clean}".`
    : `I couldn't find a matching ${noun}.`;
}
