import { useEffect, useRef, useState } from 'react';
import { MathText, NoteInput } from '../../components/ui';
import { chatWithQuestions } from '../../lib/ai';

const STORAGE_KEY = 'cuoti-question-chat-v1';
function readConversation() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { messages: Array.isArray(saved.messages) ? saved.messages.filter(m => ['user', 'assistant'].includes(m.role) && typeof m.content === 'string') : [], draft: typeof saved.draft === 'string' ? saved.draft : '' };
  } catch { return { messages: [], draft: '' }; }
}

export default function QuestionChat({ data, loading, offline }) {
  const [saved] = useState(readConversation);
  const [messages, setMessages] = useState(saved.messages);
  const [draft, setDraft] = useState(saved.draft);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState('');
  const controller = useRef(null);
  const bottom = useRef(null);
  const total = data.questions.length + data.core_questions.length;
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ messages, draft })); setStorageError(''); }
    catch { setStorageError('浏览器存储不可用，对话暂未保存，请复制需要保留的内容。'); }
  }, [messages, draft]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }); }, [messages, status]);
  useEffect(() => () => controller.current?.abort(), []);

  async function send(event, retry = false) {
    event?.preventDefault();
    if (controller.current || (!retry && !draft.trim())) return;
    const next = retry ? messages : [...messages, { role: 'user', content: draft.trim() }];
    const request = new AbortController();
    controller.current = request;
    setMessages(next);
    if (!retry) setDraft('');
    setBusy(true);
    setError('');
    try {
      const content = await chatWithQuestions({ data, messages: next, signal: request.signal, onStatus: setStatus });
      if (!request.signal.aborted) setMessages([...next, { role: 'assistant', content }]);
    } catch (err) {
      if (!request.signal.aborted) setError(err.message);
    } finally {
      controller.current = null;
      setBusy(false);
      setStatus('');
    }
  }

  return <section className="question-chat" aria-label="全题库对话助手">
    <header className="question-chat-heading">
      <div><h2>全题库对话助手</h2><p>{loading ? '正在加载题库…' : `可读取 ${data.chapters.length} 个章节 · ${total} 道错题与重要例题`}{offline ? ' · 当前使用离线缓存，AI 对话仍需联网' : ''}</p></div>
      <button type="button" disabled={busy || !messages.length} onClick={() => { if (window.confirm('清空当前浏览器的对话记录？')) { setMessages([]); setError(''); } }}>清空对话</button>
    </header>
    <p className="question-chat-hint">每次提问读取全部文字资料与复习记录，按需查看原题和答案图片。复用「复习 · 长难句」API 设置，模型需支持图片与工具调用。对话和草稿自动保存在当前浏览器。</p>
    {!messages.length && <div className="question-chat-suggestions">{['根据全部错题，分析我最薄弱的知识点', '结合复习记录，安排接下来的复习重点', '总结我的常见错因和可复用的解题方法'].map(text => <button key={text} type="button" disabled={busy} onClick={() => setDraft(text)}>{text}</button>)}</div>}
    <div className="question-chat-messages" role="log" aria-label="对话记录" aria-live="polite">
      {messages.map((message, index) => <article key={index} className={`question-chat-message ${message.role}`}><strong>{message.role === 'user' ? '我' : '错题助手'}</strong><MathText text={message.content} /></article>)}
      {busy && <p className="question-chat-status" role="status">{status}</p>}
      <div ref={bottom} />
    </div>
    {error && <p className="question-chat-error" role="alert">{error} <button type="button" disabled={busy} onClick={event => send(event, true)}>重试本次提问</button></p>}
    {storageError && <p className="question-chat-error" role="alert">{storageError}</p>}
    <form onSubmit={send} className="question-chat-form">
      <NoteInput aria-label="向错题助手提问" placeholder="例如：哪些知识点最值得优先复习？也可以引用 questions:题号 追问具体题目。" value={draft} onChange={event => setDraft(event.target.value)} />
      <button type="submit" disabled={busy || loading || !draft.trim()}>{busy ? '思考中…' : '发送'}</button>
    </form>
  </section>;
}
