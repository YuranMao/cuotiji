import React, { useEffect, useRef, useState } from 'react';
import { MathText, NoteInput } from '../../components/ui';
import { analyzeKnowledgeMistakes, chatWithQuestions } from '../../lib/ai';
import { useCachedImage } from '../../lib/useCachedImage';
import { aggregate, mastery, QUESTION_TYPES, sourceRows } from './questionModel';

function CachedImage({ src, ...props }) {
  const cached = useCachedImage(src);
  return <img src={cached} {...props} />;
}

export function SourceSelect({ sources, value, onChange, disabled, label = '题目来源', exclude = [], leavesOnly = true }) {
  const parentIds = new Set(sources.map(source => source.parent_id).filter(Boolean));
  return <select aria-label={label} value={value || ''} disabled={disabled} onChange={e => onChange(e.target.value || null)}><option value="">未设置来源</option>{sourceRows(sources).filter(s => !exclude.includes(s.id) && (!leavesOnly || !parentIds.has(s.id))).map(s => <option key={s.id} value={s.id}>{s.path}</option>)}</select>;
}

export function ReviewSummary({ questions }) {
  const s = aggregate(questions);
  return <><div className="question-summary">{[['错题总数', s.total, '当前范围收录题量'], ['已掌握', s.mastered, '连续答对至少 3 次'], ['待复习', s.pending, '复习中 + 未复习'], ['复习正确率', s.rate === null ? '—' : `${s.rate}%`, '答对次数 / 总复习次数'], ['累计复习次数', s.attempts, '每次答对或答错计 1 次']].map(([label, value, hint]) => <div key={label}><small>{label}</small><strong>{value}</strong><small>{hint}</small></div>)}</div><p className="question-hint">末尾连续答对至少 3 次即已掌握，答错后重新累计。正确率与累计次数按历史答对、答错次数统计。</p><div className="question-stats-bar" role="img" aria-label={`已掌握 ${s.mastered}，复习中 ${s.reviewing}，未复习 ${s.unreviewed}`}>{[[s.mastered, '#22c55e'], [s.reviewing, '#facc15'], [s.unreviewed, '#cbd5e1']].map(([count, color], i) => <span key={i} style={{ width: `${s.total ? count / s.total * 100 : 0}%`, background: color }} />)}</div><p className="question-hint">已掌握 {s.mastered} · 复习中 {s.reviewing} · 未复习 {s.unreviewed}{s.total ? ` · 掌握率 ${Math.round(s.mastered / s.total * 100)}%` : ' · 暂无错题'}</p></>;
}

const reviewStatuses = [
  { key: 'unreviewed', label: '未复习', color: '#cbd5e1' },
  { key: 'reviewing', label: '复习中', color: '#facc15' },
  { key: 'mastered', label: '已掌握', color: '#22c55e' },
];

export function ReviewProgress({ questions }) {
  const stats = aggregate(questions);
  return <div className="review-progress">
    <div className="review-progress-track" role="img" aria-label={`共 ${stats.total} 题，未复习 ${stats.unreviewed} 题，复习中 ${stats.reviewing} 题，已掌握 ${stats.mastered} 题`} style={{ display: 'flex' }}>
      {reviewStatuses.map(status => <span key={status.key} style={{ width: `${stats.total ? stats[status.key] / stats.total * 100 : 0}%`, background: status.color }} />)}
    </div>
    <ul className="chart-legend">{reviewStatuses.map(status => <li key={status.key}><span className="chart-legend-swatch" aria-hidden="true" style={{ background: status.color }} />{status.label} {stats[status.key]} 题</li>)}</ul>
    {!stats.total && <p className="analytics-empty">暂无错题</p>}
  </div>;
}

function ChapterSources({ sources, items, questions, busy, toggle, create, reviewSource, track }) {
  // 只统计直接标注该来源的题目；父级没有直接错题时不显示题数。
  const directCounts = new Map();
  for (const question of questions) {
    if (question.source_id) directCounts.set(question.source_id, (directCounts.get(question.source_id) || 0) + 1);
  }
  const parentIds = new Set(sources.map(source => source.parent_id).filter(Boolean));
  // 来源记录完全由本章节题目的来源标签派生：题目用到哪个来源就显示哪个（含其父级）
  const included = new Set();
  for (const question of questions) {
    let id = question.source_id;
    while (id && !included.has(id)) {
      included.add(id);
      id = sources.find(s => s.id === id)?.parent_id;
    }
  }
  const doneRows = new Map(items.map(item => [item.source_id, item]));
  const leafIds = [...included].filter(id => !parentIds.has(id));
  function renderSources(parentId = null) {
    return sources.filter(s => included.has(s.id) && (s.parent_id || null) === parentId).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')).map(source => {
      const row = doneRows.get(source.id);
      const children = renderSources(source.id);
      return <li key={source.id} className={row?.done && !parentIds.has(source.id) ? 'is-done' : ''}><div className="source-tree-row"><div className="source-tree-name">{!parentIds.has(source.id) && <input type="checkbox" aria-label={`${source.name}已整理`} checked={Boolean(row?.done)} disabled={busy} onChange={() => row ? toggle(row) : track(source)} />}<button type="button" className={`source-review-link ${parentIds.has(source.id) ? 'source-tree-parent' : ''}`} disabled={busy} title={`专注刷题：${source.name}`} onClick={() => reviewSource(source)}>{source.name}</button></div>{directCounts.get(source.id) > 0 && <strong className="source-question-count">{directCounts.get(source.id)} 题</strong>}</div>{children.length > 0 && <ul>{children}</ul>}</li>;
    });
  }
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  return <aside className="analytics-panel chapter-sources">
    <div className="sources-heading"><h3>来源记录</h3><span>{leafIds.filter(id => doneRows.get(id)?.done).length} / {leafIds.length} 已整理</span></div>
    <form className="source-form" onSubmit={async e => { e.preventDefault(); if (name.trim() && await create(name.trim(), parent || null)) setName(''); }}>
      <input aria-label="来源名称" placeholder="新来源名称" maxLength={160} value={name} onChange={e => setName(e.target.value)} disabled={busy} />
      <select aria-label="新来源的父来源" value={parent} disabled={busy} onChange={e => setParent(e.target.value)}><option value="">顶级来源</option>{sourceRows(sources).map(s => <option key={s.id} value={s.id}>{s.path}</option>)}</select>
      <button disabled={busy || !name.trim()}>新建来源</button>
    </form>
    <ul className="source-list source-tree">{renderSources()}</ul>
    {!included.size && <p className="question-hint">本章题目标注来源后会自动显示在这里。</p>}
    <div className="sources-storage">本章节题数，含重要例题 · 仅统计直接标注该来源的题目</div>
  </aside>;
}

const distributionColors = ['#3556a8', '#4b6bc0', '#6281d2', '#7c97df', '#98afe9', '#b4c5f1', '#cedaf7', '#e2e9fc'];

function mathTwoChapterGuidance(chapterName) {
  const name = chapterName.replace(/\\s/g, '');
  const guides = [
    [/极限|函数与极限|连续/, '函数与极限：关注极限计算、等价无穷小与展开、连续性和间断点、数列极限；重在辨认结构并选择恰当变形。'],
    [/一元微分|导数|微分学/, '一元微分学：关注导数计算、切线与渐近线、单调性和极值、凹凸与拐点、方程根与不等式、微分中值定理；重在把导数符号与函数性质、证明目标连起来。'],
    [/一元积分|积分学|不定积分|定积分/, '一元积分学：关注不定积分与定积分计算、变限积分、几何应用、反常积分及积分不等式；重在识别积分结构、选换元或分部积分，并核对区间与收敛条件。'],
    [/多元微分|偏导|全微分|多元函数/, '多元微分学：关注偏导与全微分、复合函数求导、隐函数、极值与最值；重在链式法则、约束条件及驻点判别。'],
    [/重积分|二重积分/, '二重积分：关注区域识别、积分次序与坐标选择、对称性和几何应用；重在画清积分区域并核对边界。三重积分不属于本资料所示数二范围。'],
    [/常微分|微分方程/, '常微分方程：关注一阶方程、可降阶方程、二阶常系数线性方程及初值条件下的综合应用；重在先识别方程类型，再选通解结构并代入条件。'],
    [/行列式|矩阵/, '行列式与矩阵：关注行列式计算、矩阵运算、初等变换与秩；重在利用结构和等价变形，分清行列式性质与矩阵运算规则。'],
    [/向量|线性方程组|方程组/, '向量与线性方程组：关注线性相关、秩、解的判定、求解与解的结构；重在用秩和自由变量统一判断并写出通解。向量空间不属于本资料所示数二范围。'],
    [/特征值|特征向量|相似/, '特征值与特征向量：关注特征值计算、相似对角化、矩阵相似及实对称矩阵；重在联结特征多项式、特征子空间、可对角化条件与正交化。'],
    [/二次型/, '二次型：关注矩阵表示、合同变换、标准形、惯性指数与正定性；重在分清合同与相似，并正确关联特征值、主子式和正定判别。'],
  ];
  return guides.find(([pattern]) => pattern.test(name))?.[1] || '先依据资料中明确标注“数二”或“数一/二公共”的真题，匹配本章知识点后归纳考查方向；找不到直接证据时说明资料中缺少本章数二真题证据，不从数一、数三专属内容外推。';
}

function ChapterReviewAdvice({ chapter, kps, questions, cores, sources, busy, saveAdvice }) {
  const saved = chapter.ai_review_advice;
  const candidates = sourceRows(sources).filter(s => [...questions, ...cores].some(q => String(q.source_id) === String(s.id)));
  const [selected, setSelected] = useState(() => saved?.source_ids || candidates.filter(s => /真题/.test(s.path)).map(s => String(s.id)));
  const [result, setResult] = useState(saved || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (saved && !unsaved && !loading) { setResult(saved); setSelected(saved.source_ids || []); }
  }, [saved]);
  const matches = q => selected.includes(String(q.source_id));
  const mistakes = questions;
  const wrongCores = cores.filter(q => (q.wrong_count || 0) > 0 || q.review_log?.some(log => log.result === 'wrong'));
  const referenceCores = cores.filter(q => matches(q) || wrongCores.includes(q));
  const examCount = questions.filter(matches).length + cores.filter(matches).length;
  async function persist(value) {
    const ok = await saveAdvice(value);
    setUnsaved(ok === false);
    if (ok === false) setError('建议已生成但尚未入库，请执行 schema.sql 末尾的章节复习建议字段升级，再点击重试保存。');
    else setError('');
  }
  async function generate() {
    if (lock.current) return;
    lock.current = true;
    setLoading(true);
    setError('');
    try {
      const text = await chatWithQuestions({
        data: { chapters: [chapter], knowledge_points: kps, questions: mistakes, core_questions: referenceCores, sources, chapter_sources: [] },
        messages: [{ role: 'user', content: `依据真题，分析「${chapter.name}」全章所有错题的复习价值与复习建议，而不是只分析真题。已提供本章全部普通错题，以及有答错记录的重要例题；选中的真题重要例题即使未答错也只作为考查方向参照，不算错题。
考生科目：考研数学二。参考资料：《2027真题一网打尽-数二》，收录2009—2020专题真题及2021—2026数学二套卷。章节真题考查结论：${mathTwoChapterGuidance(chapter.name)}
真题参照仅限用户确认的来源：${candidates.filter(s => selected.includes(String(s.id))).map(s => s.path).join('、')}。其他来源都是待评估的练习题，不能算作真题证据。优先采用资料中明确标注“数二”及“数一/二公共”的题目；明确标注“仅数一”“仅数一、三”“仅数三”的内容不得作为数学二考查依据。资料中的概率篇、数一/数三专属题目不进入数学二结论。若网站所选来源并非这份资料中的真题，只能将上述章节结论作为参考，不能声称已读取该本地PDF的具体题目。
先按上述真题结论提炼考查目标、题型、难度与通用方法，再对照本章所有错题的考点、答案、备注、已有分析及复习记录，判断哪些值得优先复习，哪些只需了解或降低投入。用工具分批读取本章错题原图和答案，不能凭知识点名称臆测题意。
只输出要点式结论，总计不超过8条、正文不超过450字，不要长篇解释、逐题罗列、完整解答或重复题干。每条用短横线“-”开头，禁止数字序号。面向用户的结论禁止出现题目编号、题目ID、内部key（如questions:123、core_questions:123）或编号区间；这些标识仅供内部检索。直接使用网站中可见的知识点名称，说明复习哪个知识点、练什么方法；不能只写抽象题号或凭空编造知识点名称。固定使用三个标题：
【真题导向】1—2条：用知识点名称概括核心考查方向与常用方法，可简短标明真题来源名称，不要引用题号或key。
【优先复习】2—3条：按优先级明确写出本章应重点复习的知识点名称、通用方法与具体训练动作，合并同类错题，不用编号指代题目。
【降低投入】1—3条：用知识点名称或具体考查内容指出与真题目标偏离的偏难怪题、特殊技巧或疑似超纲内容，给出一句理由及处理建议，不列题号；没有可靠证据时明确写“暂无充分依据降低投入”。
基础计算不能仅因繁琐就舍弃；区分真题考查目标和非必要的特殊解法。已收录真题是选择性样本，不能用出现少或没出现过证明冷门、不考。缺少大纲或完整真题佐证时只说“范围待核实”，不能断言“一定超纲”“不会考”。若图片未读全，仅用一句短注说明判断范围。` }],
      });
      const value = { text, source_ids: selected, generated_at: new Date().toISOString(), question_count: mistakes.length + wrongCores.length };
      setResult(value);
      setUnsaved(true);
      await persist(value);
    } catch (err) { setError(err.message || String(err)); }
    finally { lock.current = false; setLoading(false); }
  }
  return <section className="analytics-panel chapter-review-advice">
    <h3>真题导向复习建议</h3>
    <p className="question-hint">以选定真题为参照，评估本章全部错题，简短输出优先复习与降低投入的要点。名称含“真题”的来源默认勾选，请核对。</p>
    <fieldset disabled={loading || busy} className="chapter-advice-sources"><legend>作为分析依据的真题来源</legend>{candidates.length ? candidates.map(s => <label key={s.id}><input type="checkbox" checked={selected.includes(String(s.id))} onChange={event => setSelected(current => event.target.checked ? [...current, String(s.id)] : current.filter(id => id !== String(s.id)))} />{s.path}</label>) : <p className="question-hint">本章尚无已标注来源的题目，请先在卡片顶部设置真题来源。</p>}</fieldset>
    <div className="kp-ai-toolbar"><span>以 {examCount} 道真题为参照 · 评估全章 {mistakes.length + wrongCores.length} 道错题</span><button type="button" disabled={loading || busy || !examCount || !mistakes.length && !wrongCores.length} onClick={generate}>{loading ? '正在读取真题并分析…' : result ? '重新生成建议' : '生成复习建议'}</button></div>
    {error && <p className="kp-ai-error" role="alert">{error}</p>}
    {unsaved && result && <button type="button" disabled={loading || busy} onClick={() => persist(result).catch(err => setError(err.message))}>重试保存建议</button>}
    {result?.text && <><p className="question-hint">生成于 {new Date(result.generated_at).toLocaleString('zh-CN')} · 当时分析 {result.question_count} 题 · 题库或来源选择变化后请重新生成</p><MathText text={result.text} className="kp-ai-result" /></>}
  </section>;
}

export function ChapterOverview({ chapter, kps, questions, cores, sourceProps, busy, saveAdvice }) {
  const groups = kps.filter(k => k.chapter_id === chapter.id).map(k => {
    const items = questions.filter(q => q.knowledge_point_id === k.id);
    return { id: `kp-${k.id}`, name: k.name, questions: items, stats: aggregate(items) };
  });
  const core = cores.filter(q => q.chapter_id === chapter.id);
  const all = [...groups.flatMap(g => g.questions), ...core];
  const stats = aggregate(all);
  const distribution = [...groups, { id: 'core', name: '重要例题', stats: aggregate(core) }].filter(g => g.stats.total > 0);
  const ranked = [...groups].sort((a, b) => {
    if (!a.stats.attempts) return b.stats.attempts ? 1 : 0;
    if (!b.stats.attempts) return -1;
    return b.stats.wrong / b.stats.attempts - a.stats.wrong / a.stats.attempts || b.stats.attempts - a.stats.attempts;
  });
  let offset = 0;
  const slices = distribution.map((g, index) => {
    const start = offset;
    offset += g.stats.total / stats.total * 100;
    return { ...g, color: distributionColors[index % distributionColors.length], start, end: offset };
  });
  return <section className="chapter-overview">
    <ChapterReviewAdvice key={chapter.id} chapter={chapter} kps={kps.filter(k => k.chapter_id === chapter.id)} questions={groups.flatMap(g => g.questions)} cores={core} sources={sourceProps.sources} busy={busy} saveAdvice={saveAdvice} />
    <div className="chapter-dashboard">
      <section className="analytics-panel overview-summary">
        <h3>总体信息</h3>
        <ReviewSummary questions={all} />
      </section>
      <div className="chapter-charts">
        <section className="analytics-panel accuracy-panel">
          <h3>知识点错误率</h3>
          <p className="question-hint">随复习记录更新，按错误率从高到低排列</p>
          {ranked.length ? <div className="accuracy-chart">
            <div className="accuracy-axis" aria-hidden="true">{[100, 75, 50, 25, 0].map(value => <span key={value}>{value}%</span>)}</div>
            <div className="accuracy-scroll"><div className="accuracy-columns" style={{ minWidth: `${ranked.length * 66}px` }}>
              {ranked.map(g => {
                const rate = g.stats.attempts ? g.stats.wrong / g.stats.attempts * 100 : null;
                return <div className="accuracy-column" key={g.id} title={`${g.name}：${rate === null ? '暂无复习记录' : `错误率 ${rate.toFixed(1)}%，答错 ${g.stats.wrong} / 复习 ${g.stats.attempts} 次`}`}>
                  <div className="accuracy-bar-area"><div className={`accuracy-bar ${rate === null ? 'no-record' : ''}`} style={{ height: `${rate || 0}%` }}><span>{rate === null ? '—' : `${Math.round(rate)}%`}</span></div></div>
                  <span className="accuracy-label">{g.name}</span>
                </div>;
              })}
            </div></div>
          </div> : <p className="analytics-empty">添加知识点后显示错误率图表。</p>}
          <p className="chart-footnote">错误率 = 答错次数 / 复习次数；— 表示暂无记录</p>
        </section>
        <section className="analytics-panel distribution-panel">
          <h3>错题数量分布</h3>
          <p className="question-hint">按知识点统计收录题量</p>
          {stats.total ? <>
            <div className="question-pie" role="img" aria-label={slices.map(g => `${g.name} ${g.stats.total} 题，占 ${(g.stats.total / stats.total * 100).toFixed(1)}%`).join('；')} style={{ background: `conic-gradient(${slices.map(g => `${g.color} ${g.start}% ${g.end}%`).join(',')})` }} />
            <ul className="pie-legend">{slices.map(g => <li key={g.id} title={`${g.name}：${g.stats.total} 题，占 ${(g.stats.total / stats.total * 100).toFixed(1)}%`}><span className="chart-legend-swatch" style={{ background: g.color }} /><span>{g.name}</span><strong>{g.stats.total}</strong></li>)}</ul>
          </> : <div className="pie-empty"><div className="question-pie" /><p className="analytics-empty">暂无错题</p></div>}
        </section>
      </div>
      <ChapterSources key={chapter.id} {...sourceProps} questions={all} />
    </div>
  </section>;
}

export function KnowledgeAnalysis({ chapter, kp, questions, saveAnalysis, core = false, busy = false }) {
  const [result, setResult] = useState(kp.ai_analysis || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => { if (!unsaved && !loading) setResult(kp.ai_analysis || ''); }, [kp.ai_analysis]);
  async function persist(analysis) {
    const saved = await saveAnalysis(analysis);
    setUnsaved(saved === false);
    setError(saved === false ? '分析已生成，但入库失败。请确认已执行 schema.sql 中相应的分析字段迁移后重试保存。' : '');
  }
  async function analyze() {
    setLoading(true);
    setError('');
    try {
      const analysis = await analyzeKnowledgeMistakes({ chapter, kp, questions: core ? questions.map(q => ({ ...q, note: [q.tag && `题型标签：${q.tag}`, q.note].filter(Boolean).join('\n') })) : questions });
      setResult(analysis);
      setUnsaved(true);
      await persist(analysis);
    }
    catch (err) { setError(err.message || String(err)); }
    finally { setLoading(false); }
  }
  return <div className="kp-ai-analysis">
    <div className="kp-ai-toolbar"><span>读取{core ? '本章重要例题集' : '本知识点'} {questions.length} 道{core ? '重要例题' : '错题'}、答案与备注</span><button type="button" disabled={loading || busy || !questions.length} onClick={analyze}>{loading ? '分析中…' : result ? '重新分析' : '开始分析'}</button></div>
    {error && <p className="kp-ai-error" role="alert">{error}</p>}
    {unsaved && result && <button type="button" disabled={loading || busy} onClick={() => persist(result).catch(err => setError(err.message))}>重试保存分析</button>}
    {result ? <MathText text={result} className="kp-ai-result" /> : !error && <p className="question-hint">AI 将结合题目图片、文字答案和你的备注，按【出题倾向】【知识点共性-归纳题型】【题型方法总结】【逐题思路】【复习价值评估】五部分输出。</p>}
  </div>;
}

export function KnowledgeNote({ kp, chapter, questions, save, saveAnalysis, busy }) {
  const [tab, setTab] = useState('note');
  return <div className="kp-note-block"><div className="kp-note-header"><div className="kp-note-tabs" role="tablist" aria-label="知识点学习工具"><button type="button" role="tab" aria-selected={tab === 'note'} className={`kp-note-tab ${tab === 'note' ? 'active' : ''}`} onClick={() => setTab('note')}>我的笔记</button><button type="button" role="tab" aria-selected={tab === 'analysis'} className={`kp-note-tab ${tab === 'analysis' ? 'active' : ''}`} onClick={() => setTab('analysis')}>AI 错因分析</button></div></div>{tab === 'note' ? <MathNote ariaLabel="知识点笔记" placeholder="记录重点、易错点或公式…" value={kp.note} disabled={busy} onSave={save} className="kp-note-content" /> : <KnowledgeAnalysis chapter={chapter} kp={kp} questions={questions} saveAnalysis={saveAnalysis} />}</div>;
}

function MathNote({ value = '', onSave, disabled, placeholder = '点击填写…', ariaLabel, className = '' }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <div className="math-note-editor" onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget) && e.target.value === value) setEditing(false); }}>
    <NoteInput autoFocus aria-label={ariaLabel} value={value} disabled={disabled} placeholder={placeholder} onSave={async text => { const ok = await onSave(text); if (ok !== false) setEditing(false); return ok; }} />
  </div>;
  return <div className={`math-note-view ${value ? '' : 'is-empty'} ${className}`.trim()} role="button" tabIndex={disabled ? -1 : 0} aria-label={`编辑${ariaLabel}`} title="点击编辑，支持 $公式$" onClick={() => { if (!disabled) setEditing(true); }} onKeyDown={e => { if (!disabled && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setEditing(true); } }}>
    {value ? <MathText text={value} /> : <span className="math-note-placeholder">{placeholder}</span>}
  </div>;
}

function CardNote({ question, save, busy }) {
  return <div className="question-note"><div>备注</div><MathNote ariaLabel="错题备注" placeholder="点击填写备注，支持 $公式$" value={question.note} disabled={busy} onSave={save} className="question-note-content" /></div>;
}

export function QuestionCard({ question: q, core, busy, update, record, removeLog, editAnswer, preview, previewImage, move, convert, remove, editTag, dragProps, sources }) {
  const [revealed, setRevealed] = useState(false);
  const m = mastery(q);
  const log = q.review_log || [];
  return <article className="question-card" data-id={q.id} style={core ? { borderLeft: '3px solid #e67e22' } : undefined} {...dragProps}><div className="card-img-wrap" role="button" tabIndex={0} onClick={preview} onKeyDown={e => { if (e.key === 'Enter') preview(); }}><CachedImage src={q.image_data} alt={core ? '重要例题' : '错题'} loading="lazy" draggable={false} /><span className="drag-handle question-card-handle">⠿</span></div><div className="card-info"><div className="question-type-row"><span className="question-type-label">题型</span><select className="question-type-select" aria-label="题型" value={q.question_type || ''} disabled={busy} onChange={e => update({ question_type: e.target.value || '' })}><option value="">未设置</option>{QUESTION_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></div><div className="question-source"><span>来源</span><SourceSelect sources={sources} value={q.source_id} disabled={busy} onChange={source_id => update({ source_id })} /></div>{!core && <><div className="card-date">首次上传：{q.first_upload_date}</div>{q.file_name && <div className="card-date">{q.file_name}</div>}</>}<div className={`answer-section ${revealed ? 'revealed' : ''}`} onClick={() => setRevealed(true)}><div className="answer-title">答案 <button className="answer-edit-btn" onClick={e => { e.stopPropagation(); editAnswer(); }}>编辑</button></div><MathNote ariaLabel="文字答案" placeholder="填写文字答案…" value={q.answer} disabled={busy} onSave={answer => update({ answer })} className="answer-content" />{q.answer_image && <CachedImage className="answer-image" src={q.answer_image} alt="答案图片" onClick={e => { e.stopPropagation(); if (revealed) previewImage(q.answer_image); else setRevealed(true); }} />}{!revealed && <button className="answer-mask" onClick={() => setRevealed(true)}>点击显示答案</button>}</div><CardNote question={q} busy={busy} save={note => update({ note })} />{core && <div className="question-core-tag">{q.tag || '未分类'} <button onClick={editTag} title="修改题型标签">编辑</button></div>}<div className="progress-section">{m.mastered && <span className="card-badge">✓ 已掌握</span>}<div className="progress-header"><span className="review-label">连续答对 {m.streak} / 3（共答 {m.correct + m.wrong} 次）</span></div><div className="progress-bar-wrap"><div className={`progress-bar-fill ${m.mastered ? 'full' : ''}`} style={{ width: `${Math.min(m.streak / 3 * 100, 100)}%` }} /></div><div className="review-dates">{log.slice(-8).reverse().map((entry, index) => <span key={log.length - 1 - index} className={`review-date-tag ${entry.result === 'correct' ? 'tag-correct' : 'tag-wrong'}`}>{entry.date} {entry.result === 'correct' ? '✓' : '✗'}<button disabled={busy} title="删除这条记录" onClick={() => removeLog(log.length - 1 - index)}>×</button></span>)}</div></div><div className="card-actions"><button className="btn-correct" disabled={busy} onClick={() => record(true)}>答对了</button><button className="btn-wrong" disabled={busy} onClick={() => record(false)}>还不会</button><button className="btn-delete" disabled={busy} onClick={remove}>删除</button><button className="btn-delete" disabled={busy} title="转移题目" onClick={move}>↗</button><button className="btn-delete" disabled={busy} onClick={convert}>{core ? '转为普通题' : '转为例题'}</button></div></div></article>;
}

function FullscreenImage({ image, onClose }) {
  const dialog = useRef(null);
  const viewport = useRef(null);
  const picture = useRef(null);
  const [fitWidth, setFitWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const cachedSrc = useCachedImage(image.src);

  useEffect(() => {
    const previous = document.activeElement;
    const modal = dialog.current;
    modal.showModal();
    const resize = () => {
      const img = picture.current;
      if (img?.naturalWidth) {
        setFitWidth(Math.min(img.naturalWidth, viewport.current.clientWidth - 32, (viewport.current.clientHeight - 32) * img.naturalWidth / img.naturalHeight));
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(viewport.current);
    resize();
    picture.current.addEventListener('load', resize);
    const img = picture.current;
    return () => {
      observer.disconnect();
      img.removeEventListener('load', resize);
      modal.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  return <dialog ref={dialog} className="preview-fullscreen-image" aria-label={`${image.label}放大查看`} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => e.stopPropagation()} onKeyDown={e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  }}>
    <div className="preview-fullscreen-toolbar">
      <strong>{image.label}</strong>
      <div className="preview-fullscreen-tools">
        <button type="button" disabled={zoom <= 0.5} onClick={() => setZoom(value => Math.max(0.5, value - 0.25))} aria-label="缩小图片">− 缩小</button>
        <span aria-live="polite">{Math.round(zoom * 100)}%</span>
        <button type="button" disabled={zoom >= 5} onClick={() => setZoom(value => Math.min(5, value + 0.25))} aria-label="放大图片">＋ 放大</button>
        <button type="button" onClick={() => { setZoom(1); viewport.current.scrollTo(0, 0); }}>适应屏幕</button>
        <button type="button" autoFocus onClick={onClose} aria-label="关闭图片放大">关闭 ×</button>
      </div>
    </div>
    <div ref={viewport} className="preview-fullscreen-viewport" tabIndex={0} aria-label="图片查看区域，可滚动查看放大图片">
      <div className="preview-fullscreen-canvas">
        <img ref={picture} src={cachedSrc} alt={image.label} draggable={false} style={fitWidth ? { width: `${fitWidth * zoom}px` } : undefined} />
      </div>
    </div>
  </dialog>;
}

export function ImagePreview({ state, questions, busy, onClose, record, update }) {
  const [index, setIndex] = useState(state.index || 0);
  const [answerVisible, setAnswerVisible] = useState(false);
  const [fullscreenImage, setFullscreenImage] = useState(null);

  function openImage(event, src, label) {
    event.currentTarget.focus();
    setFullscreenImage({ src, label });
  }

  const touch = useRef(null);
  const closeButton = useRef(null);
  const q = state.ids ? questions.find(item => (item._previewKey || item.id) === state.ids[index]) : null;
  const m = q ? mastery(q) : null;
  const addedAt = q?.first_upload_date || q?.created_at;
  function navigate(direction) {
    if (busy || fullscreenImage || !state.ids) return;
    setIndex(i => Math.max(0, Math.min(state.ids.length - 1, i + direction)));
    setAnswerVisible(false);
  }
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    return () => { document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    const handler = e => {
      if (fullscreenImage) return;
      if (e.key === 'Tab') {
        const focusable = [...closeButton.current.closest('[role="dialog"]').querySelectorAll('button:not(:disabled),textarea:not(:disabled),[tabindex="0"]')].filter(el => !el.closest('[hidden]'));
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      if (e.isComposing || e.target.matches('input,textarea,[contenteditable="true"]')) return;
      if (e.key === 'Escape') { if (!busy) onClose(); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); navigate(e.key === 'ArrowLeft' ? -1 : 1); }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  });
  return <div className="img-preview-overlay show" role="dialog" aria-modal="true" aria-label="图片预览" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}><div className="img-preview-header"><div className="preview-heading"><span className="preview-mode">{state.ids ? '专注复习' : '图片预览'}</span><strong>{state.ids ? `${state.title || (state.core ? '重要例题' : '错题')} · ${index + 1} / ${state.ids.length}` : '查看图片'}</strong></div><div className="preview-header-end"><span className="preview-keyboard-hint">← → 切题 · Esc 退出</span><button ref={closeButton} disabled={busy} onClick={onClose} aria-label="关闭图片预览">关闭 ×</button></div></div><div className={`preview-body ${q ? '' : 'preview-image-only'}`}><div className="preview-canvas"><div className="img-preview-stage" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }} onTouchStart={e => { touch.current = e.touches.length === 1 && (!window.visualViewport || window.visualViewport.scale <= 1) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }} onTouchMove={e => { if (touch.current && (e.touches.length !== 1 || Math.abs(e.touches[0].clientY - touch.current.y) > 24)) touch.current = null; }} onTouchCancel={() => { touch.current = null; }} onTouchEnd={e => { const start = touch.current; touch.current = null; if (!start || e.touches.length || e.changedTouches.length !== 1) return; const dx = e.changedTouches[0].clientX - start.x, dy = e.changedTouches[0].clientY - start.y; if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5) navigate(dx < 0 ? 1 : -1); }}><CachedImage src={q?.image_data || state.src} alt="图片预览，点击放大" draggable={false} role="button" tabIndex={0} className="preview-zoom-trigger" onClick={e => openImage(e, q?.image_data || state.src, '题目图片')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openImage(e, q?.image_data || state.src, '题目图片'); } }} /></div>{q && <div className="preview-navigation"><button disabled={busy || index === 0} onClick={() => navigate(-1)}>← 上一题</button><span>{index + 1} <span>/ {state.ids.length}</span></span><button disabled={busy || index === state.ids.length - 1} onClick={() => navigate(1)}>下一题 →</button></div>}</div>{q && <aside className="preview-sidebar"><p className="preview-eyebrow">添加时间：{addedAt ? <time dateTime={addedAt}>{q.first_upload_date || new Date(addedAt).toLocaleString('zh-CN', { hour12: false })}</time> : '未记录'}</p>{q.question_type && <p className="preview-eyebrow">题型：<strong>{q.question_type}</strong></p>}<div className="preview-answer-heading"><div><span className="preview-eyebrow">先思考，再核对</span><h2>答案与解析</h2></div><button disabled={busy} aria-expanded={answerVisible} aria-controls="preview-answer" onClick={() => setAnswerVisible(!answerVisible)}>{answerVisible ? '收起答案' : '查看答案'}</button></div>{!answerVisible && <div className="preview-answer-empty"><span aria-hidden="true">?</span><strong>给自己一点思考空间</strong><p>完成作答后，点击「查看答案」核对思路。</p></div>}<section id="preview-answer" className="img-preview-answer" hidden={!answerVisible} aria-label="题目答案"><MathNote key={q._previewKey || q.id} ariaLabel="文字答案" placeholder="填写文字答案…" value={q.answer} disabled={busy} onSave={answer => update(q, { answer })} className="answer-content" />{q.answer_image && <CachedImage src={q.answer_image} alt="答案图片，点击放大" role="button" tabIndex={0} className="preview-zoom-trigger" onClick={e => openImage(e, q.answer_image, '答案图片')} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openImage(e, q.answer_image, '答案图片'); } }} />}</section><div className="img-preview-controls"><div className="preview-progress-heading"><strong>掌握进度</strong><span className={m.mastered ? 'is-mastered' : ''}>{m.mastered ? '已掌握' : `连续答对 ${m.streak} / 5`}</span></div><progress max={5} value={Math.min(m.streak, 5)} aria-label="连续答对进度" /><div className="preview-review-status" aria-live="polite">答对 {m.correct} 次 · 答错 {m.wrong} 次{busy ? ' · 保存中…' : ''}</div><div className="img-preview-actions"><button className="preview-wrong" disabled={busy} onClick={() => record(q, false)}>× 还不会</button><button className="preview-correct" disabled={busy} onClick={() => record(q, true)}>✓ 答对了</button></div><p className="preview-review-hint">连续答对 5 次，标记为已掌握</p></div></aside>}</div>{fullscreenImage && <FullscreenImage image={fullscreenImage} onClose={() => setFullscreenImage(null)} />}</div>;
}
