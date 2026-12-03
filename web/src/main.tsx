import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Plus, Send, PanelLeftClose, PanelLeftOpen, MessageSquare, Trash2, Cpu, Sparkles, ChevronDown, Menu, Square, Globe2 } from 'lucide-react'
import './style.css'

type Source = { title: string; url: string; snippet?: string }
type ImageResult = { title: string; url: string; source: string }
type Message = { role: 'user' | 'assistant'; content: string; sources?: Source[]; images?: ImageResult[] }
type Chat = { id: string; title: string; model: string; updated: number; messages: Message[]; requestId?: string; jobId?: string; jobStatus?: string; webSearch?: boolean }
const MODEL2 = 'huihui_ai/qwen3.5-abliterated:2B-q4_K'
const MODEL4 = 'huihui_ai/qwen3.5-abliterated:4B-q4_K'
const STORAGE = 'radxa-local-chat-v1'

function App() {
  const [chats, setChats] = useState<Chat[]>(() => { try { return JSON.parse(localStorage.getItem(STORAGE) || '[]') } catch { return [] } })
  const [active, setActive] = useState<string | null>(() => localStorage.getItem(STORAGE + '-active'))
  const [model, setModel] = useState(MODEL2)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [sidebar, setSidebar] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  const [theme, setTheme] = useState(() => { const t=localStorage.getItem('cyberdeck-theme'); return ['black','light','purple','blue'].includes(t||'') ? t! : 'black' })
  const [searchEnabled, setSearchEnabled] = useState(() => localStorage.getItem('cyberdeck-search-enabled') !== 'false')
  const watchers = useRef(new Set<string>())
  const cancelRequested = useRef(new Set<string>())
  const endRef = useRef<HTMLDivElement>(null)
  const current = chats.find(c => c.id === active) || null

  useEffect(() => { localStorage.setItem(STORAGE, JSON.stringify(chats)) }, [chats])
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('cyberdeck-theme', theme) }, [theme])
  useEffect(() => { localStorage.setItem('cyberdeck-search-enabled', String(searchEnabled)) }, [searchEnabled])
  useEffect(() => { if (active) localStorage.setItem(STORAGE + '-active', active); else localStorage.removeItem(STORAGE + '-active') }, [active])
  useEffect(() => { fetch('/api/health').then(r => r.ok ? setStatus('online') : setStatus('offline')).catch(() => setStatus('offline')) }, [])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [current?.messages, busy])

  const newChat = () => { setActive(null); setDraft(''); setError(''); setMenuOpen(false) }
  const removeChat = (id: string, e: React.MouseEvent) => { e.stopPropagation(); setChats(prev => prev.filter(c => c.id !== id)); if (active === id) setActive(null) }
  const updateMessages = (id: string, messages: Message[]) => setChats(prev => prev.map(c => c.id === id ? { ...c, messages, updated: Date.now() } : c))

  const watchJob = async (initial: Chat) => {
    if (!initial.requestId || watchers.current.has(initial.id)) return
    watchers.current.add(initial.id)
    const id = initial.id
    try {
      let jobId = initial.jobId
      if (!jobId) {
        const start = await fetch('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: initial.requestId, model: initial.model, messages: initial.messages.slice(0, -1), web_search: initial.webSearch !== false }) })
        if (!start.ok) throw new Error((await start.json()).error || `HTTP ${start.status}`)
        const data = await start.json(); jobId = data.job_id
        setChats(prev => prev.map(c => c.id === id ? { ...c, jobId, jobStatus: data.status } : c))
      }
      if (cancelRequested.current.has(id)) { cancelRequested.current.delete(id); await fetch(`/api/jobs/${encodeURIComponent(jobId!)}`, { method: 'DELETE' }) }
      while (true) {
        const response = await fetch(`/api/jobs/${encodeURIComponent(jobId!)}`, { cache: 'no-store' })
        if (!response.ok) throw new Error(`Сервер ответил ${response.status}`)
        const job = await response.json()
        setChats(prev => prev.map(c => c.id === id ? { ...c, jobId, jobStatus: job.status, messages: [...c.messages.slice(0, -1), { role: 'assistant', content: job.answer || '', sources: job.sources || [], images: job.images || [] }] } : c))
        if (['completed','failed','cancelled'].includes(job.status)) { if (job.error) setError(job.error); break }
        await new Promise(resolve => setTimeout(resolve, 700))
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Связь с Radxa потеряна; ответ сохранён на сервере и продолжится при переподключении.') }
    finally { watchers.current.delete(id) }
  }
  useEffect(() => { chats.filter(c => c.requestId && !['completed','failed','cancelled'].includes(c.jobStatus || '')).forEach(c => { void watchJob(c) }) }, [chats.length])

  const send = async () => {
    const text = draft.trim()
    if (!text || busy) return
    setError(''); setDraft('')
    const id = active || (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)
    const base: Chat = current || { id, title: text.length > 42 ? text.slice(0, 42) + '…' : text, model, updated: Date.now(), messages: [] }
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const next: Message[] = [...base.messages, { role: 'user', content: text }, { role: 'assistant', content: '' }]
    const queued = { ...base, model: current?.model || model, messages: next, requestId, jobId: undefined, jobStatus: 'starting', webSearch: searchEnabled }
    if (!current) { setChats(prev => [queued, ...prev]); setActive(id) } else setChats(prev => prev.map(c => c.id === id ? queued : c))
    setBusy(true)
    await watchJob(queued)
    setBusy(false)
  }

  const chooseModel = (m: string) => { setModel(m); if (current) setChats(prev => prev.map(c => c.id === current.id ? { ...c, model: m } : c)); setMenuOpen(false) }
  const stop = async () => { if (!current) return; if (!current.jobId) { cancelRequested.current.add(current.id); return } try { await fetch(`/api/jobs/${encodeURIComponent(current.jobId)}`, { method: 'DELETE' }) } catch {} }
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }
  const themeNames: Record<string,string> = {black:'Чёрная',light:'Светлая',purple:'Фиолетовая',blue:'Синяя'}
  const generating = !!current && ['starting','queued','running'].includes(current.jobStatus || '')

  return <div className="app-shell">
    {sidebar && <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Sparkles size={17}/></div><span>CyberDeck<span className="brand-light"> AI</span></span><button className="icon-btn hide-sidebar" title="Скрыть меню" onClick={() => setSidebar(false)}><PanelLeftClose size={18}/></button></div>
      <button className="new-chat" onClick={newChat}><Plus size={17}/>Новый чат<span className="shortcut">⌘ K</span></button>
      <div className="side-label">ИСТОРИЯ</div>
      <div className="chat-list">{chats.map(chat => <button key={chat.id} className={'chat-item ' + (active === chat.id ? 'selected' : '')} onClick={() => { setActive(chat.id); setModel(chat.model) }}><MessageSquare size={15}/><span>{chat.title || 'Новый чат'}</span><span className="delete-chat" role="button" title="Удалить чат" onClick={e => removeChat(chat.id, e)}><Trash2 size={14}/></span></button>)}</div>
      <div className="side-bottom"><div className="connection"><i className={'dot ' + status}></i><span>{status === 'online' ? 'Radxa подключена' : status === 'offline' ? 'Нет связи с сервером' : 'Проверяю сервер…'}</span></div><div className="private-note">Переписки хранятся только в этом браузере</div></div>
    </aside>}
    <main className="main">
      <header className="topbar"><div className="top-left">{!sidebar && <button className="icon-btn" onClick={() => setSidebar(true)} title="Показать меню"><PanelLeftOpen size={19}/></button>}<button className="model-select" onClick={() => setMenuOpen(v => !v)}><span className="model-dot"><Cpu size={14}/></span><span>{(current?.model || model).includes(':2B') ? 'Qwen 2B' : 'Qwen 4B'}</span><ChevronDown size={15}/></button>{menuOpen && <div className="model-menu"><button onClick={() => chooseModel(MODEL2)}><b>Qwen 2B</b><small>Быстрые повседневные задачи</small></button><button onClick={() => chooseModel(MODEL4)}><b>Qwen 4B</b><small>Более сложные вопросы</small></button></div>}</div><div className="top-status"><i className={'dot ' + status}></i>{status === 'online' ? 'Radxa подключена' : status === 'offline' ? 'Сервер недоступен' : 'Подключение'}</div><button className="theme-toggle" onClick={() => setTheme(t => ['black','light','purple','blue'][(['black','light','purple','blue'].indexOf(t)+1)%4])} title="Сменить тему">◐ {themeNames[theme]}</button><button className="mobile-menu icon-btn" onClick={() => setSidebar(v => !v)}><Menu size={20}/></button></header>
      <section className={'conversation ' + (!current ? 'welcome' : '')}>
        {!current || current.messages.length === 0 ? <div className="welcome-card"><div className="welcome-icon"><Sparkles size={25}/></div><p className="eyebrow">ВАША ЛОКАЛЬНАЯ МОДЕЛЬ</p><h1>О чём поговорим?</h1><p className="welcome-sub">Ответ генерируется на Radxa. Поиск в интернете включён.</p><div className="suggestions"><button onClick={() => setDraft('Объясни простыми словами, как работает оперативная память.')}>Объяснить сложную тему <span>↗</span></button><button onClick={() => setDraft('Напиши Python-скрипт для ') }>Помочь с кодом <span>↗</span></button><button onClick={() => setDraft('Переведи на английский: ') }>Перевести текст <span>↗</span></button></div></div> : <div className="messages">{current.messages.map((m, i) => <div key={i} className={'message-row ' + m.role}><div className={'avatar ' + m.role}>{m.role === 'user' ? 'Вы' : <Sparkles size={16}/>}</div><div className="message-content">{m.content ? <div className="message-text">{m.content}</div> : (current.jobStatus === 'running' || current.jobStatus === 'queued' || current.jobStatus === 'starting') && i === current.messages.length - 1 ? <div className="thinking"><span></span><span></span><span></span></div> : null}{!!m.images?.length && <div className="image-results">{m.images.map(img => <a href={img.source || img.url} target="_blank" rel="noreferrer" key={img.url}><img src={img.url} alt={img.title} loading="lazy"/><span>{img.title}</span></a>)}</div>}{!!m.sources?.length && <div className="source-list"><b><Globe2 size={13}/> Источники</b>{m.sources.map((src,n)=><a key={src.url} href={src.url} target="_blank" rel="noreferrer">[{n+1}] {src.title}</a>)}</div>}</div></div>)}{error && <div className="error-box">Не удалось получить ответ: {error}</div>}<div ref={endRef}/></div>}
      </section>
      <footer className="composer-wrap"><div className="composer"><textarea value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={onKey} placeholder="Напишите сообщение…" rows={1} aria-label="Сообщение"/><div className="composer-tools"><button className={'search-toggle '+(searchEnabled?'active':'')} onClick={()=>setSearchEnabled(v=>!v)} title="Когда включено, запрос отправляется поисковым службам в интернете"><Globe2 size={14}/> Интернет-поиск {searchEnabled?'вкл':'выкл'}</button><span className="hint">Enter — отправить · Shift + Enter — новая строка</span>{generating ? <button className="send-btn stop" onClick={stop} title="Остановить ответ"><Square size={14}/></button> : <button className="send-btn" onClick={send} disabled={!draft.trim() || busy} title="Отправить"><Send size={17}/></button>}</div></div><p className="disclaimer">При поиске текст запроса передаётся поисковым службам. Генерация идёт локально на Radxa.</p></footer>
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>)

