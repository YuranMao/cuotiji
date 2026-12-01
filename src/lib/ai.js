import { getSentenceSettings } from '../features/review/reviewModel';
import { withTimeout } from './request';

const ANALYSIS_PROMPT = '你是一名考研错题诊断老师。请阅读学生提供的知识点、全部错题（题目图片）、文字答案、答案图片和备注，只做归纳总结，不要逐题回答，不要复述每道题的解题步骤，也不要按题号逐题分析。严格按以下两个标题输出：\n【知识点共性】合并重复问题，归纳这些错题共同考查的概念、共性错因、易混点和知识漏洞。\n【该题型方法总结】提炼该题型通用的识别方法、解题策略和检查要点，形成可复用的方法总结，不写具体每题的完整解答。\n公式使用 LaTeX（$...$ 或 $$...$$）。不要臆造看不到的题目内容；若无法读取图片，仅依据已有文字答案和备注总结，并明确说明。';

export async function analyzeKnowledgeMistakes({ chapter, kp, questions }) {
  const settings = getSentenceSettings();
  if (!settings.apiKey) throw new Error('请先在「复习 · 长难句」的 API 设置中配置 API Key');
  if (!questions.length) throw new Error('当前知识点还没有错题');

  const content = [{ type: 'text', text: `章节：${chapter.name}\n知识点：${kp.name}${kp.note ? `\n知识点笔记：${kp.note}` : ''}\n下面按顺序提供本知识点的 ${questions.length} 道错题、答案和备注。` }];
  questions.forEach((question, index) => {
    content.push({ type: 'text', text: `\n第 ${index + 1} 题${question.question_type ? `（${question.question_type}）` : ''}：` });
    if (question.image_data) content.push({ type: 'image_url', image_url: { url: question.image_data } });
    if (question.answer) content.push({ type: 'text', text: `文字答案：${question.answer}` });
    if (question.answer_image) {
      content.push({ type: 'text', text: '答案图片：' });
      content.push({ type: 'image_url', image_url: { url: question.answer_image } });
    }
    if (question.note) content.push({ type: 'text', text: `学生备注：${question.note}` });
  });

  const base = settings.apiUrl.replace(/\/$/, '');
  const response = await withTimeout(fetch(base + (base.endsWith('/v1') ? '/chat/completions' : '/v1/chat/completions'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({ model: settings.model, temperature: 0.2, messages: [{ role: 'system', content: ANALYSIS_PROMPT }, { role: 'user', content }] }),
  }), 120000, 'AI 错因分析');
  if (!response.ok) throw new Error(`AI 请求失败（${response.status}），请检查 API 设置及模型是否支持图片`);
  const result = await response.json();
  const analysis = result.choices?.[0]?.message?.content;
  if (!analysis) throw new Error('AI 未返回分析内容');
  return analysis;
}
