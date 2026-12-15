import React, { useCallback, useEffect, useRef, useState } from 'react';
import { sb, uploadImage } from '../../lib/supabase';
import { isNetworkError, withRetry, withTimeout } from '../../lib/request';
import { applyQueuedUpdates, countQueue, enqueue, flushQueue, listQueue } from '../../lib/offlineQueue';
import { Modal, Field, NoteInput } from '../../components/ui';
import { aggregate, chapterSubject, coreToQuestionPayload, inferSubject, loadTodayPracticePaper, mastery, ordered, PRACTICE_PLAN, questionToCorePayload, sourcePath, QUESTION_TYPES, SUBJECT_OPTIONS, utcDate } from './questionModel';
import { ChapterOverview, ImagePreview, KnowledgeAnalysis, KnowledgeNote, QuestionCard, ReviewProgress, SourceSelect } from './QuestionParts';
import { readQuestionCache, saveQuestionCache } from './questionCache';
import QuestionChat from './QuestionChat';
import './questions.css';

const tables = ['chapters', 'knowledge_points', 'questions', 'core_questions', 'sources', 'chapter_sources'];
const initialData = Object.fromEntries(tables.map(t => [t, []]));
const colors = ['#3b82f6', '#16a34a', '#f59e0b', '#ef4444', '#9333ea'];

function ImageInput({ value, onChange, label }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!value || typeof value === 'string') { setPreview(value || ''); return; }
    const url = URL.createObjectURL(value);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);
  return <Field label={label}><div className={`image-upload-area ${value ? 'has-image' : ''}`}><input type="file" accept="image/*" capture="environment" aria-label={label} onChange={e => { const file = e.target.files?.[0]; if (file) onChange(file); }} />{preview ? <img src={preview} alt={label} /> : <div className="placeholder">点击上传或拍照</div>}</div>{value && <button type="button" onClick={() => onChange('')}>移除图片</button>}</Field>;
}

export default function QuestionWorkspace({ notify }) {
  const [data, setData] = useState(initialData);
  const [selection, setSelection] = useState({ chapter: null, kp: null, core: false });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [pending, setPending] = useState(0);
  const offlineRef = useRef(false);
  useEffect(() => { offlineRef.current = offline; }, [offline]);
  const [sourceError, setSourceError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [modal, setModal] = useState(null);
  const closeModal = useCallback(() => { if (!lock.current) setModal(null); }, []);
  const [preview, setPreview] = useState(null);
  const [practice, setPractice] = useState(null);
  const drag = useRef(null);
  const contentRef = useRef(null);
  useEffect(() => { contentRef.current?.scrollTo({ top: 0 }); }, [selection.chapter, selection.kp, selection.core]);
  const chapters = ordered(data.chapters), kps = ordered(data.knowledge_points);
  const chapter = chapters.find(c => c.id === selection.chapter);
  const kp = kps.find(k => k.id === selection.kp);
  const table = selection.core ? 'core_questions' : 'questions';
  const chapterTotal = chapter ? data.questions.filter(q => kps.some(k => k.id === q.knowledge_point_id && k.chapter_id === chapter.id)).length + data.core_questions.filter(q => q.chapter_id === chapter.id).length : 0;
  const visible = ordered(data[table].filter(q => selection.core ? q.chapter_id === selection.chapter : q.knowledge_point_id === selection.kp));
  if (!selection.core) {
    const examSourceIds = new Set(data.sources.filter(source => /真题/.test(sourcePath(data.sources, source.id))).map(source => String(source.id)));
    visible.sort((a, b) => Number(examSourceIds.has(String(b.source_id))) - Number(examSourceIds.has(String(a.source_id))));
  }
  const toast = useCallback(message => notify?.(message), [notify]);
  const refreshPending = useCallback(async () => { setPending(await countQueue()); }, []);
  useEffect(() => { void refreshPending(); }, [refreshPending]);
  const flush = useCallback(async () => {
    const result = await flushQueue(async task => {
      const response = await withTimeout(sb.from(task.table).update(task.payload).eq(task.key.column, task.key.value), 15000, '同步离线修改');
      if (response.error) throw response.error;
    });
    await refreshPending();
    if (result.sent) toast(`已自动同步 ${result.sent} 项离线修改`);
    if (result.skipped) toast(`有 ${result.skipped} 项离线修改已失效，已跳过`);
    return result;
  }, [refreshPending, toast]);
  const sourceQuestions = preview?.sourceId ? [
    ...data.questions.filter(q => kps.some(k => k.id === q.knowledge_point_id && k.chapter_id === preview.chapterId)).map(q => ({ ...q, _table: 'questions', _previewKey: `questions:${q.id}` })),
    ...data.core_questions.filter(q => q.chapter_id === preview.chapterId).map(q => ({ ...q, _table: 'core_questions', _previewKey: `core_questions:${q.id}` })),
  ] : [];
  // 套卷按打开时的顺序取题，但题目数据要从最新 data 读取，否则复习记录不会累计。
  const practiceQuestions = preview?.practice ? preview.practiceQuestions.map(p => {
    const row = (p._table === 'core_questions' ? data.core_questions : data.questions).find(r => r.id === p.id);
    return row ? { ...row, _table: p._table, _previewKey: p._previewKey } : p;
  }) : [];
  function reviewSource(source) {
    const ids = new Set([source.id]);
    let size;
    do {
      size = ids.size;
      data.sources.forEach(s => { if (ids.has(s.parent_id)) ids.add(s.id); });
    } while (size !== ids.size);
    const questions = ordered(data.questions.filter(q => ids.has(q.source_id) && kps.some(k => k.id === q.knowledge_point_id && k.chapter_id === chapter.id)));
    const cores = ordered(data.core_questions.filter(q => ids.has(q.source_id) && q.chapter_id === chapter.id));
    const keys = [...questions.map(q => `questions:${q.id}`), ...cores.map(q => `core_questions:${q.id}`)];
    if (!keys.length) return toast('该来源在本章节暂无错题');
    setPreview({ sourceId: source.id, chapterId: chapter.id, title: source.name, ids: keys, index: 0 });
  }
  function openPractice() {
    const paper = loadTodayPracticePaper({ chapters: data.chapters, kps: data.knowledge_points, questions: data.questions, cores: data.core_questions });
    setPractice(paper);
  }
  function beginPractice() {
    if (!practice?.picked?.length) return toast('暂无可抽取的题目，请先给题目设置题型');
    const picked = practice.picked;
    setPractice(null);
    setPreview({ practice: true, title: '模拟套卷', ids: picked.map(q => q._previewKey), practiceQuestions: picked, index: 0 });
  }
  const cacheToData = cache => cache ? ({ chapters: cache.chapters || [], knowledge_points: cache.kps || [], questions: cache.questions || [], core_questions: cache.coreQuestions || cache.core_questions || [], sources: cache.sources || [], chapter_sources: cache.chapter_sources || [] }) : null;
  const reload = useCallback(async ({ silent = false } = {}) => {
    // 缓存优先：有缓存就先渲染，避免网络超时时界面长时间空白
    const cache = await readQuestionCache();
    const queued = await listQueue();
    const cachedData = applyQueuedUpdates(cacheToData(cache), queued);
    if (cachedData && (cachedData.chapters.length || cachedData.questions.length)) {
      setData(cachedData);
      setLoading(false);
    }
    try {
      const results = await Promise.all(tables.map(t => withRetry(async () => {
        const rows = [];
        for (let start = 0; ; start += 1000) {
          const result = await sb.from(t).select('*').order('id').range(start, start + 999);
          if (result.error) return result;
          rows.push(...result.data);
          if (result.data.length < 1000) return { data: rows, error: null };
        }
      }, { retries: 1, timeout: 15000, delay: 600, label: `加载${t}` })));
      const failure = results.slice(0, 4).find(r => r.error);
      if (failure) throw failure.error;
      const sourceFailure = results.slice(4).find(r => r.error);
      setSourceError(sourceFailure ? `来源功能加载失败，请先执行来源迁移 SQL：${sourceFailure.error.message}` : '');
      const next = applyQueuedUpdates(Object.fromEntries(tables.map((t, i) => [t, results[i].data || []])), queued);
      setData(next);
      setOffline(false);
      setError('');
      await saveQuestionCache(next);
      if (queued.length) void flush();
    } catch (err) {
      if (cachedData) {
        setOffline(true);
        if (!silent) notify?.(isNetworkError(err) ? `网络不通，已显示离线缓存（${err.message}）` : `加载失败，已显示离线缓存：${err.message}`);
        return;
      }
      throw err;
    }
  }, [notify, flush]);
  useEffect(() => { let active = true; reload().catch(err => { if (active) { setError(err.message); notify?.(`加载失败: ${err.message}`); } }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [reload]);
  useEffect(() => { if (!loading && (data.chapters.length || data.questions.length)) void saveQuestionCache(data); }, [data, loading]);
  useEffect(() => {
    const home = () => { setSelection({ chapter: null, kp: null, core: false }); setSidebarOpen(false); };
    window.addEventListener('cuoti:home', home);
    return () => window.removeEventListener('cuoti:home', home);
  }, []);
  // 轻量保活 + 自动重试：定期发一个极小的请求，断网恢复后自动补齐离线修改。
  const syncing = useRef(false);
  const syncNow = useCallback(async () => {
    if (syncing.current) return;
    syncing.current = true;
    try { await reload({ silent: true }).catch(() => {}); await flush(); }
    finally { syncing.current = false; }
  }, [reload, flush]);
  useEffect(() => {
    let timer;
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { setOffline(true); timer = setTimeout(tick, 50000); return; }
      try {
        const result = await withTimeout(sb.from('chapters').select('id', { head: true }), 12000, '连接检测');
        if (result.error) throw result.error;
        if (cancelled) return;
        if (offlineRef.current) await syncNow();
        else setOffline(false);
      } catch { if (!cancelled) setOffline(true); }
      if (!cancelled) timer = setTimeout(tick, 50000);
    };
    timer = setTimeout(tick, 50000);
    const online = () => { clearTimeout(timer); void tick(); };
    const offlineHandler = () => setOffline(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', offlineHandler);
    return () => { cancelled = true; clearTimeout(timer); window.removeEventListener('online', online); window.removeEventListener('offline', offlineHandler); };
  }, [syncNow]);
  function choose(next) { setSelection(next); setSidebarOpen(false); }
  async function run(action, message) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    try { await action(); if (message) toast(message); return true; }
    catch (err) {
      if (isNetworkError(err)) { setOffline(true); toast('网络不通，此操作需要联网，请稍后重试'); }
      else toast(`操作失败: ${err.message || err}`);
      return false;
    }
    finally { lock.current = false; setBusy(false); }
  }
  async function checked(query) { const result = await withTimeout(query, 30000, '保存操作'); if (result.error) throw result.error; return result.data; }
  async function patchRaw(t, id, payload) {
    const applyLocal = () => setData(current => ({ ...current, [t]: current[t].map(item => item.id === id ? { ...item, ...payload } : item) }));
    try {
      await checked(sb.from(t).update(payload).eq('id', id));
      applyLocal();
      return false;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      // 断网时先写本地队列并乐观更新，避免修改丢失。
      await enqueue({ table: t, key: { column: 'id', value: id }, payload });
      applyLocal();
      setOffline(true);
      void refreshPending();
      return true;
    }
  }
  const patch = (t, id, payload, message) => run(async () => {
    const queued = await patchRaw(t, id, payload);
    if (queued) toast('网络不通，已保存在本地，联网后自动同步');
    else if (message) toast(message);
  });
  async function addChapterSourceRaw(chapterId, source, done = false) {
    const row = await checked(sb.from('chapter_sources').upsert({ chapter_id: chapterId, source_id: source.id, name: source.name, done }, { onConflict: 'chapter_id,source_id', ignoreDuplicates: true }).select());
    if (row.length) setData(current => ({ ...current, chapter_sources: [...current.chapter_sources, ...row] }));
    else await reload();
  }
  const createSource = (name, parent_id) => run(async () => {
    const source = await checked(sb.from('sources').insert({ name, parent_id }).select().single());
    setData(current => ({ ...current, sources: [...current.sources, source] }));
  }, '来源已创建，题目标注后自动显示');
  function record(t, q, correct) {
    const field = correct ? 'correct_count' : 'wrong_count';
    const review_log = [...(q.review_log || []), { date: utcDate(), result: correct ? 'correct' : 'wrong' }];
    return patch(t, q.id, { [field]: (q[field] || 0) + 1, review_log }, correct ? mastery({ review_log }).mastered ? '恭喜！已掌握！' : `答对了（连续 ${mastery({ review_log }).streak}/3）` : '已记录答错');
  }
  function removeLog(t, q, index) {
    if (!window.confirm('确定删除这条正确/错误记录吗？')) return;
    const log = [...(q.review_log || [])];
    const [entry] = log.splice(index, 1);
    const field = entry.result === 'correct' ? 'correct_count' : 'wrong_count';
    return patch(t, q.id, { review_log: log, [field]: Math.max(0, (q[field] || 0) - 1) }, '记录已删除');
  }
  function remove(t, item) {
    const message = t === 'chapters' ? '确定删除该章节及所有知识点和错题？' : t === 'knowledge_points' ? '确定删除该知识点及所有错题？' : '确定删除该题目？';
    if (!window.confirm(message)) return;
    return run(async () => {
      await checked(sb.from(t).delete().eq('id', item.id));
      await reload();
      if ((t === 'chapters' && selection.chapter === item.id) || (t === 'knowledge_points' && selection.kp === item.id)) choose({ chapter: null, kp: null, core: false });
    }, '已删除');
  }
  function directory(kind, item) {
    if (kind === 'kp' && !chapters.length) return toast('请先添加章节');
    setModal({ kind, id: item?.id, name: item?.name || '', chapter: item?.chapter_id || selection.chapter || chapters[0]?.id || '', color: item?.color || '', note: item?.note || '', subject: kind === 'chapter' ? (item?.subject || inferSubject(item?.name)) : '' });
  }
  function questionModal(q) {
    setModal({ kind: 'question', id: q?.id, table, chapter: selection.chapter, kp: selection.kp || kps[0]?.id || '', image: q?.image_data || '', answer: q?.answer || '', answerImage: q?.answer_image || '', tag: q?.tag || '', source_id: q?.source_id || null, question_type: q?.question_type || '' });
  }
  function transfer(kind, item) {
    const targetCore = kind === 'convert' ? !selection.core : selection.core;
    const chapterOnly = kind === 'kpMove' || targetCore;
    const allowedChapters = chapters.filter(c => !((kind === 'kpMove' || (kind === 'move' && selection.core)) && c.id === (item.chapter_id || selection.chapter)));
    if (!allowedChapters.length || (!chapterOnly && !kps.length)) return toast('没有可用的目标位置，请先创建章节或知识点');
    const ch = allowedChapters.some(c => c.id === selection.chapter) ? selection.chapter : allowedChapters[0].id;
    const availableKps = kps.filter(k => k.chapter_id === ch && !(kind === 'move' && !selection.core && k.id === item.knowledge_point_id));
    setModal({ kind, item, sourceTable: table, core: targetCore, chapterOnly, allowedChapters, chapter: ch, kp: availableKps[0]?.id || '' });
  }
  async function imageUrl(value, folder) {
    if (!value) return '';
    return typeof value === 'string' && !value.startsWith('data:') ? value : uploadImage(value, folder);
  }
  async function saveModal(e) {
    e.preventDefault();
    const m = modal;
    if (m.kind === 'chapter' || m.kind === 'kp') {
      if (!m.name.trim()) return toast('请输入名称');
      if (m.kind === 'kp' && !m.chapter) return toast('请选择章节');
    }
    if (m.kind === 'question' && !m.id && !m.image) return toast('请上传题目图片');
    if (['move', 'kpMove', 'convert'].includes(m.kind) && (!m.chapter || (!m.chapterOnly && !m.kp))) return toast('请选择有效的目标位置');
    const ok = await run(async () => {
      if (m.kind === 'chapter' || m.kind === 'kp') {
        const t = m.kind === 'chapter' ? 'chapters' : 'knowledge_points';
        const payload = m.kind === 'chapter' ? { name: m.name.trim(), subject: m.subject || '' } : { name: m.name.trim(), chapter_id: Number(m.chapter), color: m.color, note: m.note };
        if (m.id) await patchRaw(t, m.id, payload);
        else await checked(sb.from(t).insert({ ...payload, sort_order: data[t].filter(item => t === 'chapters' || item.chapter_id === Number(m.chapter)).length + 1 }));
        if (m.kind === 'kp' && m.id === selection.kp) setSelection(s => ({ ...s, chapter: Number(m.chapter) }));
        await reload();
      } else if (m.kind === 'question') {
        const answer_image = await imageUrl(m.answerImage, 'answers');
        const answer = m.answer;
        const question_type = m.question_type || '';
        if (m.id) await patchRaw(m.table, m.id, { answer, answer_image, source_id: m.source_id, question_type });
        else {
          const core = m.table === 'core_questions';
          const payload = { image_data: await imageUrl(m.image, core ? 'core' : 'questions'), source_id: m.source_id, answer, answer_image, question_type, correct_count: 0, wrong_count: 0, review_log: [], ...(core ? { chapter_id: Number(m.chapter), tag: m.tag.trim() } : { knowledge_point_id: Number(m.kp), first_upload_date: utcDate(), file_name: typeof m.image === 'object' ? m.image.name || '' : '' }) };
          await checked(sb.from(m.table).insert(payload));
          await reload();
        }
      } else if (m.kind === 'tag') await patchRaw('core_questions', m.item.id, { tag: m.name.trim() });
      else if (m.kind === 'kpMove') {
        await patchRaw('knowledge_points', m.item.id, { chapter_id: Number(m.chapter) });
        if (selection.kp === m.item.id) choose({ chapter: Number(m.chapter), kp: null, core: false });
      } else if (m.kind === 'move') {
        await patchRaw(m.sourceTable, m.item.id, m.core ? { chapter_id: Number(m.chapter) } : { knowledge_point_id: Number(m.kp) });
      } else if (m.kind === 'convert') {
        const targetTable = m.core ? 'core_questions' : 'questions';
        const payload = m.core ? questionToCorePayload(m.item, Number(m.chapter)) : coreToQuestionPayload(m.item, Number(m.kp));
        const inserted = await checked(sb.from(targetTable).insert(payload).select('id').single());
        try { await checked(sb.from(m.sourceTable).delete().eq('id', m.item.id)); }
        catch (err) {
          const rollback = await sb.from(targetTable).delete().eq('id', inserted.id);
          if (rollback.error) throw new Error(`${err.message}；回滚失败：${rollback.error.message}，请检查重复题目`);
          throw err;
        }
        await reload();
        choose({ chapter: Number(m.chapter), kp: m.core ? null : Number(m.kp), core: m.core });
      }
    }, '已保存');
    if (ok) setModal(null);
  }
  function dragProps(t, item, parent) {
    const clear = element => element?.classList.remove('drop-before', 'drop-after');
    return {
      draggable: !busy,
      onDragStart: e => {
        if (e.target.closest('button,input,textarea,select')) { e.preventDefault(); return; }
        drag.current = { t, id: item.id, parent };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(item.id));
        e.currentTarget.classList.add('dragging');
      },
      onDragEnd: e => { drag.current = null; e.currentTarget.classList.remove('dragging'); clear(e.currentTarget); },
      onDragOver: e => {
        const source = drag.current;
        if (!source || source.t !== t || source.parent !== parent || source.id === item.id) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        const rect = e.currentTarget.getBoundingClientRect();
        const before = e.clientY < rect.top + rect.height / 2;
        document.querySelectorAll('.drop-before, .drop-after').forEach(element => { if (element !== e.currentTarget) clear(element); });
        e.currentTarget.classList.toggle('drop-before', before);
        e.currentTarget.classList.toggle('drop-after', !before);
      },
      onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) clear(e.currentTarget); },
      onDrop: e => {
        e.preventDefault();
        e.stopPropagation();
        const dropAfter = e.currentTarget.classList.contains('drop-after');
        clear(e.currentTarget);
        const source = drag.current;
        drag.current = null;
        if (!source || source.t !== t || source.parent !== parent || source.id === item.id) return;
        run(async () => {
          const original = ordered(data[t].filter(q => t === 'chapters' || (t === 'knowledge_points' || t === 'core_questions' ? q.chapter_id === parent : q.knowledge_point_id === parent)));
          const moved = original.find(q => q.id === source.id);
          const rest = original.filter(q => q.id !== source.id);
          const target = rest.findIndex(q => q.id === item.id);
          if (!moved || target < 0) return;
          rest.splice(target + (dropAfter ? 1 : 0), 0, moved);
          if (rest.every((q, i) => q.id === original[i].id)) return;
          const updates = rest.map((q, i) => ({ id: q.id, payload: { sort_order: i + 1 } }));
          // 先本地生效，再尝试写服务端；断网时入队补写。
          setData(current => ({ ...current, [t]: current[t].map(row => { const found = updates.find(update => update.id === row.id); return found ? { ...row, ...found.payload } : row; }) }));
          const errors = await Promise.all(updates.map(async ({ id, payload }) => {
            try { const result = await withTimeout(sb.from(t).update(payload).eq('id', id), 20000, '排序保存'); return result.error || null; }
            catch (err) { return err; }
          }));
          const failures = errors.filter(Boolean);
          if (!failures.length) return;
          if (!failures.every(isNetworkError)) throw failures.find(err => !isNetworkError(err));
          for (const { id, payload } of updates) await enqueue({ table: t, key: { column: 'id', value: id }, payload });
          setOffline(true);
          void refreshPending();
          toast('网络不通，排序已保存在本地，联网后自动同步');
        });
      }
    };
  }
  const modalUpdate = payload => setModal(m => ({ ...m, ...payload }));
  const stats = aggregate(visible);
  const stop = fn => e => { e.stopPropagation(); fn(); };
  const chapterKps = chapter ? kps.filter(k => k.chapter_id === chapter.id) : [];
  const transferModal = modal && ['move', 'kpMove', 'convert'].includes(modal.kind);
  const modalKps = transferModal ? kps.filter(k => k.chapter_id === Number(modal.chapter) && !(modal.kind === 'move' && !modal.core && k.id === modal.item.knowledge_point_id)) : [];

  return <div className="question-workspace">
    {chapter && <div className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} />}
    <div className="body-row">
      {chapter && <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-actions">
          <h2>目录</h2>
          <button disabled={busy} onClick={() => directory('kp')}>+ 添加知识点</button>
          <button title="返回所有章节" onClick={() => choose({ chapter: null, kp: null, core: false })}>返回</button>
        </div>
        <div className="sidebar-tree">
          <div className="tree-chapter">
            <div className="kp-list open">
              {chapterKps.map(k => <div key={k.id} className={`kp-item ${selection.kp === k.id ? 'active' : ''} ${k.color ? 'custom-color' : ''}`} style={k.color ? { '--kp-color': k.color } : undefined} {...dragProps('knowledge_points', k, chapter.id)} tabIndex={0} role="button" onClick={() => choose({ chapter: chapter.id, kp: k.id, core: false })} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose({ chapter: chapter.id, kp: k.id, core: false }); } }}>
                <span className="drag-handle">⠿</span>
                <span className="kp-name">{k.name}<button className="edit-btn kp-edit-btn" title="编辑知识点" onClick={stop(() => directory('kp', k))}>✎</button></span>
                <span className="kp-count">{data.questions.filter(q => q.knowledge_point_id === k.id).length}</span>
                <button className="kp-move-btn" title="转移知识点" onClick={stop(() => transfer('kpMove', k))}>↗</button>
                <button className="del-kp" title="删除知识点" disabled={busy} onClick={stop(() => remove('knowledge_points', k))}>×</button>
              </div>)}
              {!chapterKps.length && <div className="question-hint">暂无知识点</div>}
              <button className={`kp-item question-core-link ${selection.core ? 'active' : ''}`} onClick={() => choose({ chapter: chapter.id, kp: null, core: true })}><span>★ 重要例题</span><span className="kp-count">{data.core_questions.filter(q => q.chapter_id === chapter.id).length}</span></button>
            </div>
          </div>
        </div>
      </aside>}
      <main className="main">
        {chapter && <div className="main-header">
          <button className="menu-btn" onClick={() => setSidebarOpen(!sidebarOpen)} title="目录">☰</button>
          <div className="breadcrumb chapter-navigation"><select className="chapter-switcher" aria-label="快速切换章节" value={chapter.id} onChange={e => choose({ chapter: Number(e.target.value), kp: null, core: false })}>{chapters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{(kp || selection.core) && <><button onClick={() => choose({ chapter: chapter.id, kp: null, core: false })}>章节概况</button><span> &gt; {selection.core ? '★ 重要例题' : kp.name}</span></>}</div>
          {kp && <div className="question-header-tools"><span className="accuracy">正确率 {stats.rate ?? 0}%（{stats.correct}/{stats.attempts}）</span><button className="header-edit-btn" onClick={() => directory('kp', kp)}>编辑知识点</button><span className="kp-color-swatches">{colors.map(color => <button key={color} disabled={busy} className="kp-color-swatch" style={{ background: color }} title={`设置颜色 ${color}`} onClick={() => patch('knowledge_points', kp.id, { color }, '目录颜色已更新')} />)}<button className="kp-color-default" disabled={busy} onClick={() => patch('knowledge_points', kp.id, { color: '' }, '目录颜色已重置')}>默认</button></span></div>}
          <span className="total-count">本章错题 {chapterTotal}</span>
          {(kp || selection.core) && <button className="add-btn" disabled={busy} onClick={() => questionModal()}>{selection.core ? '+ 重要例题' : '+ 错题'}</button>}
        </div>}
        <div className="main-content" ref={contentRef}><div className="panel active" id="panelCuoti">
          {loading && <p className="question-hint">正在加载…</p>}
          {sourceError && <p className="source-error" role="alert">{sourceError}<button disabled={busy} onClick={() => run(reload)}>重新加载</button></p>}
          {(offline || pending > 0) && <p className="question-hint" role="status">{offline ? '离线模式（上次缓存）' : '网络已恢复'}{pending > 0 ? ` · ${pending} 项修改待同步` : ''}<button disabled={busy} onClick={() => run(() => reload())}>重新同步</button></p>}
          {error && <div role="alert">加载失败：{error}<button onClick={() => run(async () => { await reload(); setError(''); }, '数据已同步')}>重试</button></div>}
          {!chapter ? <section className="chapter-home">
            <header className="home-heading">
              <div><p>错题集</p><h1>章节总览</h1><p>共 {chapters.length} 个章节 · {data.questions.length + data.core_questions.length} 题</p></div>
              <div className="home-actions"><button className="add-btn practice-btn" disabled={busy} onClick={openPractice}>🎯 模拟刷题</button><button className="add-btn" disabled={busy} onClick={() => directory('chapter')}>+ 添加章节</button></div>
            </header>
            <QuestionChat data={data} loading={loading} offline={offline} />
            <div className="chapter-grid">
              {chapters.map((ch, index) => {
                const children = kps.filter(k => k.chapter_id === ch.id);
                const questions = [...data.questions.filter(q => children.some(k => k.id === q.knowledge_point_id)), ...data.core_questions.filter(q => q.chapter_id === ch.id)];
                return <article className="chapter-card" key={ch.id} {...dragProps('chapters', ch, null)}>
                  <button className="chapter-card-open" onClick={() => choose({ chapter: ch.id, kp: null, core: false })}>
                    <span className="chapter-card-index">{String(index + 1).padStart(2, '0')}</span>
                    <h2>{ch.name}</h2>
                    <span className="chapter-card-meta"><span className="chapter-subject-badge">{chapterSubject(ch)}</span>{children.length} 个知识点 · {questions.length} 题</span>
                  </button>
                  <div className="chapter-card-tools"><span className="drag-handle">⠿</span><button className="edit-btn" title="编辑章节" disabled={busy} onClick={() => directory('chapter', ch)}>编辑</button><button className="del-chapter" title="删除章节" disabled={busy} onClick={() => remove('chapters', ch)}>删除</button></div>
                  <ReviewProgress questions={questions} />
                </article>;
              })}
            </div>
            {!loading && !chapters.length && <div className="empty-state"><p>添加章节，即可开始记录错题</p></div>}
          </section> : <>
            {kp && <KnowledgeNote key={kp.id} kp={kp} chapter={chapter} questions={visible} busy={busy} save={note => patch('knowledge_points', kp.id, { note }, '笔记已保存')} saveAnalysis={ai_analysis => patch('knowledge_points', kp.id, { ai_analysis }, 'AI 分析已入库')} />}
            {(kp || selection.core) ? <>
              {selection.core && <section className="analytics-panel chapter-review-advice"><h3>重要例题 · AI 错因分析</h3><KnowledgeAnalysis key={`core-${chapter.id}`} chapter={chapter} kp={{ name: '重要例题集', ai_analysis: chapter.core_ai_analysis || '' }} questions={visible} core busy={busy} saveAnalysis={core_ai_analysis => patch('chapters', chapter.id, { core_ai_analysis }, '重要例题分析已保存')} /></section>}
              <div className="question-grid">{visible.map(q => <QuestionCard key={`${table}-${q.id}`} question={q} sources={data.sources} core={selection.core} busy={busy} update={payload => patch(table, q.id, payload, '已保存')} record={correct => record(table, q, correct)} removeLog={index => removeLog(table, q, index)} editAnswer={() => questionModal(q)} preview={() => setPreview({ core: selection.core, ids: visible.map(item => item.id), index: visible.findIndex(item => item.id === q.id) })} previewImage={src => setPreview({ src })} move={() => transfer('move', q)} convert={() => transfer('convert', q)} remove={() => remove(table, q)} editTag={() => setModal({ kind: 'tag', item: q, name: q.tag || '' })} dragProps={dragProps(table, q, selection.core ? selection.chapter : selection.kp)} />)}</div>
              {!visible.length && <div className="empty-state"><p>当前目录暂无{selection.core ? '重要例题' : '错题'}，点击上方按钮添加</p></div>}
            </> : <ChapterOverview chapter={chapter} kps={kps} questions={data.questions} cores={data.core_questions} busy={busy} saveAdvice={ai_review_advice => patch('chapters', chapter.id, { ai_review_advice }, '章节复习建议已保存')} sourceProps={{ reviewSource, sources: data.sources, items: data.chapter_sources.filter(s => s.chapter_id === chapter.id), busy, create: (name, parent) => createSource(name, parent), track: source => run(() => addChapterSourceRaw(chapter.id, source, true), '整理进度已保存'), toggle: item => patch('chapter_sources', item.id, { done: !item.done }, '整理进度已保存') }} />}
          </>}
        </div></div>
      </main>
    </div>
    {modal && <Modal title={modal.kind === 'chapter' ? `${modal.id ? '编辑' : '添加'}章节` : modal.kind === 'kp' ? `${modal.id ? '编辑' : '添加'}知识点` : modal.kind === 'question' ? modal.id ? '编辑题目答案' : modal.table === 'core_questions' ? '添加重要例题' : '添加错题' : modal.kind === 'tag' ? '修改题型标签' : modal.kind === 'convert' ? modal.core ? '转为重要例题' : '转为知识点错题' : modal.kind === 'kpMove' ? '转移知识点及其中错题' : '转移题目'} onClose={closeModal}><form onSubmit={saveModal}><fieldset disabled={busy} className="question-form-fields">{['chapter', 'kp', 'tag'].includes(modal.kind) && <Field label={modal.kind === 'tag' ? '题型标签' : '名称'}><input autoFocus required={modal.kind !== 'tag'} value={modal.name} onChange={e => modalUpdate({ name: e.target.value })} /></Field>}{modal.kind === 'chapter' && <Field label="学科（用于抽取套卷）"><select value={modal.subject} onChange={e => modalUpdate({ subject: e.target.value })}><option value="">未设置</option>{SUBJECT_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>}{modal.kind === 'kp' && <><Field label="所属章节"><select value={modal.chapter} onChange={e => modalUpdate({ chapter: Number(e.target.value) })}>{chapters.map(ch => <option key={ch.id} value={ch.id}>{ch.name}</option>)}</select></Field><Field label="目录颜色"><select value={modal.color} onChange={e => modalUpdate({ color: e.target.value })}><option value="">默认</option>{colors.map(color => <option key={color} value={color}>{color}</option>)}</select></Field><Field label="笔记"><NoteInput aria-label="知识点笔记" value={modal.note} onChange={e => modalUpdate({ note: e.target.value })} /></Field></>}{modal.kind === 'question' && <><Field label="题型"><select value={modal.question_type} onChange={e => modalUpdate({ question_type: e.target.value })}><option value="">未设置</option>{QUESTION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></Field>{!modal.id && <>{modal.table === 'core_questions' ? <><Field label="所属章节"><select value={modal.chapter} onChange={e => modalUpdate({ chapter: Number(e.target.value) })}>{chapters.map(ch => <option key={ch.id} value={ch.id}>{ch.name}</option>)}</select></Field><Field label="题型标签"><input value={modal.tag} onChange={e => modalUpdate({ tag: e.target.value })} /></Field></> : <Field label="所属知识点"><select required value={modal.kp} onChange={e => modalUpdate({ kp: Number(e.target.value) })}>{chapters.map(ch => <optgroup key={ch.id} label={ch.name}>{kps.filter(k => k.chapter_id === ch.id).map(k => <option key={k.id} value={k.id}>{ch.name} &gt; {k.name}</option>)}</optgroup>)}</select></Field>}<ImageInput label="上传题目图片" value={modal.image} onChange={image => modalUpdate({ image })} /></>}<Field label="来源"><SourceSelect sources={data.sources} value={modal.source_id} onChange={source_id => modalUpdate({ source_id })} /></Field><Field label="答案"><NoteInput aria-label="文字答案" value={modal.answer} onChange={e => modalUpdate({ answer: e.target.value })} /></Field><ImageInput label="上传答案图片" value={modal.answerImage} onChange={answerImage => modalUpdate({ answerImage })} /></>}{transferModal && <><Field label="目标章节"><select value={modal.chapter} onChange={e => { const ch = Number(e.target.value); const target = kps.find(k => k.chapter_id === ch && !(modal.kind === 'move' && !modal.core && k.id === modal.item.knowledge_point_id)); modalUpdate({ chapter: ch, kp: target?.id || '' }); }}>{modal.allowedChapters.map(ch => <option key={ch.id} value={ch.id}>{ch.name}</option>)}</select></Field>{!modal.chapterOnly && <Field label="目标知识点"><select required value={modal.kp} disabled={!modalKps.length} onChange={e => modalUpdate({ kp: Number(e.target.value) })}>{!modalKps.length && <option value="">该章节无可用知识点</option>}{modalKps.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}</select></Field>}</>}<div className="modal-btns"><button type="button" className="btn-cancel" onClick={() => setModal(null)}>取消</button><button type="submit" className="btn-confirm">{busy ? '保存中…' : '保存'}</button></div></fieldset></form></Modal>}
    {practice && <Modal title="模拟刷题 · 抽取套卷" onClose={() => { if (!busy) setPractice(null); }}>
      <p className="question-hint">按学科与题型随机抽取：高数 7 选择 / 5 填空 / 5 大题，线代 3 选择 / 1 填空 / 1 大题。未标注题型的题目不会被抽取，题目不足时按现有数量抽取。</p>
      <table className="practice-plan-table"><thead><tr><th>学科</th><th>题型</th><th>需求</th><th>题库</th><th>抽取</th></tr></thead><tbody>
        {practice.details.map((d, i) => d.skipped
          ? <tr key={i} className="practice-skipped"><td colSpan={5}>{d.subject}：{d.reason}</td></tr>
          : <tr key={i}><td>{d.subject}</td><td>{d.type}</td><td>{d.requested}</td><td className={d.available < d.requested ? 'practice-low' : ''}>{d.available}</td><td><strong>{d.picked}</strong></td></tr>)}
      </tbody></table>
      <p className="question-hint">本次共抽取 <strong>{practice.picked.length}</strong> 题。</p>
      <p className="question-hint">每日固定一套，防止中途退出重抽。今日已生成：{practice.fromCache ? '从缓存恢复' : '首次抽取'}。</p>
      <div className="modal-btns"><button type="button" className="btn-cancel" disabled={busy} onClick={() => setPractice(null)}>取消</button><button type="button" className="btn-cancel" disabled={busy || practice.fromCache} title="每天只抽一版，明天会自动生成新卷">{practice.fromCache ? '今日已锁定' : '换今日这套'}</button><button type="button" className="btn-confirm" disabled={busy || !practice.picked.length} onClick={beginPractice}>开始刷题</button></div>
    </Modal>}
    {preview && <ImagePreview state={preview} questions={preview.practice ? practiceQuestions : preview.sourceId ? sourceQuestions : data[preview.core ? 'core_questions' : 'questions']} busy={busy} onClose={() => setPreview(null)} record={(q, correct) => record(q._table || (preview.core ? 'core_questions' : 'questions'), q, correct)} update={(q, payload) => patch(q._table || (preview.core ? 'core_questions' : 'questions'), q.id, payload, '答案已保存')} />}
  </div>;
}
