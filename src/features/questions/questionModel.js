export const ordered = items => [...items].sort((a, b) => (a.sort_order || a.id) - (b.sort_order || b.id));
export const utcDate = () => new Date().toISOString().slice(0, 10);
export function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function mastery(question) {
  const log = question.review_log || [];
  let streak = 0;
  for (let i = log.length - 1; i >= 0 && log[i].result === 'correct'; i--) streak++;
  const correct = question.correct_count || 0;
  const wrong = question.wrong_count || 0;
  return { streak, correct, wrong, mastered: streak >= 5, reviewed: log.length > 0 || correct + wrong > 0 };
}
export function aggregate(questions) {
  const stats = { total: questions.length, mastered: 0, reviewing: 0, unreviewed: 0, correct: 0, wrong: 0 };
  questions.forEach(q => {
    const m = mastery(q);
    stats.correct += m.correct;
    stats.wrong += m.wrong;
    stats[m.mastered ? 'mastered' : m.reviewed ? 'reviewing' : 'unreviewed']++;
  });
  stats.pending = stats.total - stats.mastered;
  stats.attempts = stats.correct + stats.wrong;
  stats.rate = stats.attempts ? Math.round(stats.correct / stats.attempts * 100) : null;
  return stats;
}
export function questionToCorePayload(q, chapterId) {
  return { chapter_id: chapterId, image_data: q.image_data, source_id: q.source_id || null, answer: q.answer || '', answer_image: q.answer_image || '', question_type: q.question_type || '', tag: q.note || '', note: '', sort_order: 0, correct_count: q.correct_count || 0, wrong_count: q.wrong_count || 0, review_log: q.review_log || [] };
}
export function coreToQuestionPayload(q, kpId) {
  return { knowledge_point_id: kpId, image_data: q.image_data, source_id: q.source_id || null, answer: q.answer || '', answer_image: q.answer_image || '', question_type: q.question_type || '', note: q.tag || '', first_upload_date: localDate(), file_name: q.name || '', sort_order: 0, correct_count: q.correct_count || 0, wrong_count: q.wrong_count || 0, review_log: q.review_log || [] };
}
export function sourcePath(sources, id) {
  const names = [], visited = new Set();
  let source = sources.find(s => s.id === id);
  while (source && !visited.has(source.id)) {
    visited.add(source.id);
    names.unshift(source.name);
    source = sources.find(s => s.id === source.parent_id);
  }
  return names.join('/');
}
export function sourceRows(sources, questions = []) {
  const counts = new Map(sources.map(s => [s.id, 0]));
  for (const q of questions) {
    const visited = new Set();
    let source = sources.find(s => s.id === q.source_id);
    while (source && !visited.has(source.id)) {
      visited.add(source.id);
      counts.set(source.id, counts.get(source.id) + 1);
      source = sources.find(s => s.id === source.parent_id);
    }
  }
  return sources.map(s => ({ ...s, path: sourcePath(sources, s.id), count: counts.get(s.id) })).sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
}
export const normalizeNote = note => String(note || '').replace(/\\begin\{tabular\}(\{[^\n]*\})/g, '\\begin{array}$1').replace(/\\end\{tabular\}/g, '\\end{array}').replace(/\\(?:toprule|midrule|bottomrule)/g, '\\hline');

// 可用学科（章节归类，用于按学科抽取套卷）
export const SUBJECT_OPTIONS = ['高数', '线代', '概率', '政治', '英语', '专业课', '其他'];

// 按章节名称推断学科，未设置 subject 的旧章节也能被正确归类
export function inferSubject(name) {
  const text = String(name || '');
  if (/高数|高等数学|微积分/.test(text)) return '高数';
  if (/线代|线性代数/.test(text)) return '线代';
  if (/概率|概率论|数理统计/.test(text)) return '概率';
  if (/政治/.test(text)) return '政治';
  if (/英语/.test(text)) return '英语';
  if (/专业/.test(text)) return '专业课';
  return '其他';
}

export function chapterSubject(chapter) {
  return chapter?.subject || inferSubject(chapter?.name);
}

// 题型标签
export const QUESTION_TYPES = ['选择', '填空', '大题'];

// 给题目附加来源表标识，供混合刷题预览匹配
export function withTableKeys(questions, table) {
  return (questions || []).map(q => ({ ...q, _table: table, _previewKey: `${table}:${q.id}` }));
}

// 套卷抽取计划：学科 -> 题型 -> 数量
export const PRACTICE_PLAN = {
  高数: { 选择: 7, 填空: 5, 大题: 5 },
  线代: { 选择: 3, 填空: 1, 大题: 1 },
};

function seededShuffle(arr, seed) {
  const a = [...arr];
  let s = seed >>> 0;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000; };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function seedFromString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// 按计划抽取题目；相同 seed 得到相同结果，便于每日固定一套卷
export function buildPracticePaper({ chapters, kps, questions, cores }, plan = PRACTICE_PLAN, seed = 0) {
  const chapterSubjectMap = new Map(chapters.map(c => [c.id, chapterSubject(c)]));
  const kpChapterMap = new Map(kps.map(k => [k.id, k.chapter_id]));
  const subjectsInUse = new Set(chapters.map(c => chapterSubject(c)));
  const all = [
    ...withTableKeys(questions, 'questions'),
    ...withTableKeys(cores, 'core_questions'),
  ];
  const subjectOf = q => {
    const chapterId = q._table === 'questions' ? kpChapterMap.get(q.knowledge_point_id) : q.chapter_id;
    return chapterSubjectMap.get(chapterId);
  };
  const picked = [];
  const details = [];
  const base = typeof seed === 'string' ? seedFromString(seed) : seed;
  let counter = 0;
  for (const subject of Object.keys(plan)) {
    if (!subjectsInUse.has(subject)) {
      details.push({ subject, skipped: true, reason: '暂无该学科章节' });
      continue;
    }
    for (const type of Object.keys(plan[subject])) {
      const requested = plan[subject][type];
      const candidates = all.filter(q => subjectOf(q) === subject && (q.question_type || '') === type);
      const chosen = seededShuffle(candidates, base + counter++).slice(0, requested);
      picked.push(...chosen);
      details.push({ subject, type, requested, available: candidates.length, picked: chosen.length });
    }
  }
  return { picked, details, seed: typeof seed === 'string' ? seed : '' };
}

const PAPER_CACHE_KEY = 'practicePaperCache';

export function loadTodayPracticePaper({ chapters, kps, questions, cores }, plan = PRACTICE_PLAN) {
  const today = new Date().toISOString().slice(0, 10);
  let cache;
  try { cache = JSON.parse(localStorage.getItem(PAPER_CACHE_KEY) || '{}'); } catch { cache = {}; }
  if (cache.date === today && cache.picked?.length) {
    const picked = cache.picked.map(spec => {
      const table = spec.table === 'core_questions' ? cores : questions;
      return table.find(q => String(q.id) === String(spec.id));
    }).filter(Boolean);
    if (picked.length === cache.picked.length && picked.length) {
      return { picked, details: cache.details || [], seed: today, fromCache: true };
    }
  }
  const paper = buildPracticePaper({ chapters, kps, questions, cores }, plan, today);
  localStorage.setItem(PAPER_CACHE_KEY, JSON.stringify({
    date: today,
    details: paper.details,
    picked: paper.picked.map(q => ({ table: q._table, id: q.id })),
  }));
  return { ...paper, fromCache: false };
}
