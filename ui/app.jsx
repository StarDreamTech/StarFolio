import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { invoke, initialZone, dateDisplay, pageSize, preference, platformOf } from './common'
import { filtered, newView, Shelf } from './shelf'
import { Reader } from './reader'
import { Settings, useUpdates } from './settings'
import { Capture, Queue, Imports } from './imports'
import { emptyFolders, folderOptions, FolderPanel, unfiled } from './folders'
import { LockScreen } from './lock'

function prefersChinese(language) {
  return language === 'zh-Hans' || (language === 'system' && /^zh(?:-|$)/i.test(navigator.language))
}

function App() {
  const [entries, setCatalog] = useState([])
  const [folders, setFolders] = useState(emptyFolders)
  const [folderPanel, editFolder] = useState(null)
  const catalog = useMemo(() => entries.map(s => ({...s, platform:platformOf(s), folder:folders.articles[s.id]})), [entries,folders])
  const folderList = useMemo(() => folderOptions(folders,catalog), [folders,catalog])
  const folderVersion = useRef(0)
  const [path, setPath] = useState('')
  const [jobs, setJobs] = useState([])
  const [note, setNote] = useState('')
  const [view, setView] = useState(newView)
  const [article, setArticle] = useState(null)
  const [busy, setBusy] = useState(false)
  const [panel, show] = useState(null)
  const [queuing, setQueuing] = useState(false)
  const [backup, setBackup] = useState(null)
  const [paused, setPaused] = useState('')
  const [limit, setLimit] = useState(() => {
    const saved = Number(preference('profileLimit'))
    return [5,10,20,40].includes(saved) ? saved : 40
  })
  const [zone, setZone] = useState(initialZone)
  const [language, setLanguage] = useState(() => {
    const saved = preference('readingLanguage')
    return ['zh-Hans','original'].includes(saved) ? saved : 'system'
  })
  const [message, setMessage] = useState('')
  const [lockReady, setLockReady] = useState(false)
  const [lockEnabled, setLockEnabled] = useState(false)
  const [locked, setLocked] = useState(false)
  const [autoLock, setAutoLockState] = useState(() => {
    const saved = preference('autoLock')
    return ['0','1','5','15','blur'].includes(saved) ? saved : '5'
  })
  const updates = useUpdates(show)
  const search = useRef(null)
  const scroll = useRef(0)
  const generation = useRef(0)
  const refreshId = useRef(0)
  const timer = useRef(null)
  const status = useCallback((text, persist = false) => {
    clearTimeout(timer.current)
    setMessage(text)
    if (!persist) timer.current = setTimeout(() => setMessage(''), 5500)
  }, [])
  const refresh = useCallback(async () => {
    const token = ++refreshId.current
    const serial = folderVersion.current
    await Promise.all([
      invoke('folders').then(data => {
        if (token !== refreshId.current || serial !== folderVersion.current) return
        setFolders(data)
        setView(v => v.folder && v.folder !== unfiled && !data.names[v.folder] ? {...v,folder:'', page:1} : v)
      }).catch(e => status('无法读取文件夹：'+e,true)),
      invoke('catalog').then(([location, rows]) => {
        if (token !== refreshId.current) return
        setPath(location)
        setCatalog(rows)
      }).catch(e => status('无法打开书架：'+e, true)),
      invoke('archive_queue').then(items => {
        if (token !== refreshId.current) return
        setJobs(items)
        setNote('')
      }).catch(e => setNote('无法读取队列：'+e))
    ])
  }, [status])
  const displayTime = useMemo(() => dateDisplay(zone), [zone])
  const result = useMemo(() => filtered(catalog, view), [catalog, view])
  const chinese = prefersChinese(language)
  async function applyFolder(change) {
    const data = await invoke('edit_folders', {change})
    folderVersion.current++
    setFolders(data)
    if (change.type === 'remove') {
      setView(v => v.folder === change.id ? {...v, folder:'', page:1} : v)
      status('已删除文件夹，原有文章已保留。')
    } else if (change.article) {
      const name = data.names[data.articles[change.article]]
      status(name ? '已移至「'+name+'」' : '已移出文件夹。')
    } else status(change.type === 'create' ? '已创建文件夹。' : '已重命名文件夹。')
  }
  function change(section, filter) {
    setView(newView(section, filter))
    window.scrollTo(0,0)
  }
  async function read(id, preferChinese = chinese) {
    const serial = ++generation.current
    setBusy(true)
    try {
      const data = await invoke('read', {id, preferChinese})
      if (generation.current !== serial) return
      if (!article) scroll.current = window.scrollY
      setArticle({...data, serial, id})
    } catch(e) {if (generation.current === serial) status(String(e), true)}
    finally {if (generation.current === serial) setBusy(false)}
  }
  function back() {
    generation.current++
    setBusy(false)
    setArticle(null)
  }
  // Restore position only when leaving the reader. A filter change, page turn
  // or background catalog refresh must never restore an old scroll position.
  useLayoutEffect(() => {
    if (!article) window.scrollTo(0, scroll.current)
  }, [article])
  useLayoutEffect(() => {
    if (!article || view.section === 'queue') return
    const i = result.rows.findIndex(s => s.id === article.id)
    const page = 1 + Math.floor(i/pageSize)
    if (i >= 0 && page !== result.page) {
      scroll.current = 0
      setView(prev => ({...prev, page}))
    }
  }, [article, result, view.section])
  function save(key, value) {
    if (key === 'displayTimeZone') setZone(value)
    else {
      setLanguage(value)
      if (article) read(article.id, prefersChinese(value))
    }
    try {localStorage.setItem('starfolio.' + key, value)}
    catch {status('已应用偏好，但本机无法保存设置。')}
  }
  const setAutoLock = useCallback(value => {
    setAutoLockState(value)
    try {localStorage.setItem('starfolio.autoLock', value)} catch {}
  }, [])
  const lockNow = useCallback(() => {
    if (!lockEnabled) return
    show(null)
    editFolder(null)
    setLocked(true)
  }, [lockEnabled])
  useEffect(() => {
    invoke('lock_status').then(enabled => {
      setLockEnabled(!!enabled)
      setLocked(!!enabled)
      setLockReady(true)
    }).catch(() => {
      setLockEnabled(false)
      setLocked(false)
      setLockReady(true)
    })
  }, [])
  useEffect(() => {
    if (!lockEnabled || locked || autoLock === '0') return
    if (autoLock === 'blur') {
      const onBlur = () => lockNow()
      const onHide = () => {if (document.hidden) lockNow()}
      window.addEventListener('blur', onBlur)
      document.addEventListener('visibilitychange', onHide)
      return () => {
        window.removeEventListener('blur', onBlur)
        document.removeEventListener('visibilitychange', onHide)
      }
    }
    const ms = Number(autoLock) * 60 * 1000
    if (!ms) return
    let id = setTimeout(lockNow, ms)
    const bump = () => {clearTimeout(id); id = setTimeout(lockNow, ms)}
    for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, bump, {passive:true})
    return () => {
      clearTimeout(id)
      for (const ev of ['pointerdown', 'keydown', 'wheel']) window.removeEventListener(ev, bump)
    }
  }, [lockEnabled, locked, autoLock, lockNow])
  useEffect(() => {refresh()}, [refresh])
  useEffect(() => {
    function focus() {if (!article && !locked) refresh()}
    function shortcuts(e) {
      if (locked || document.querySelector('dialog[open]') || !(e.metaKey || e.ctrlKey)) return
      if (e.key.toLowerCase() === 'l' && lockEnabled) {e.preventDefault(); lockNow(); return}
      if (e.key === ',') {e.preventDefault(); show('settings')}
      if (e.key.toLowerCase() === 'k' && !article) {
        e.preventDefault()
        requestAnimationFrame(() => search.current.focus())
      }
    }
    window.addEventListener('focus', focus)
    document.addEventListener('keydown', shortcuts)
    return () => {
      window.removeEventListener('focus', focus)
      document.removeEventListener('keydown', shortcuts)
    }
  }, [refresh, article, view.section, locked, lockEnabled, lockNow])

  function chooseLimit(value) {
    setLimit(value)
    try {localStorage.setItem('starfolio.profileLimit', String(value))}
    catch {status('本次选择已生效，无法保存下次使用的篇数。')}
  }

  // One worker for the whole app, including while the queue is hidden.
  useEffect(() => {
    if (backup || paused || note || !updates.info.desktop) return
    const next = jobs.find(j => j.state === 'wechat_queued' || j.state === 'douyin_queued' || (j.profile && j.state === 'profile_queued'))
    if (!next) return
    setBackup(next)
    const wechat = next.state === 'wechat_queued'
    const douyin = next.state === 'douyin_queued'
    invoke(wechat ? 'run_wechat_job' : douyin ? 'run_douyin_job' : 'run_profile_job', {id:next.id}).then(async result => {
      setJobs(list => list.map(j => j.id === next.id ? result : j))
      status(wechat ? result.reason || '公众号文章已归档，可离线阅读。' :
        douyin ? result.reason || '抖音图文已归档，可离线阅读。' :
        '@'+next.profile.handle+' · '+(result.report || result.reason))
      await refresh()
    }).catch(error => {
      setPaused('备份已暂停，点击刷新状态重试。'+error)
    }).finally(() => setBackup(null))
  }, [backup, paused, note, jobs, updates.info.desktop, refresh, status])

  const close = () => show(null)
  async function enqueue(url) {
    if (queuing) return
    setQueuing(true)
    try {
      const job = url == null ? await invoke('enqueue_clipboard', {limit}) : await invoke('enqueue_url', {url,limit})
      if (panel === 'new') close()
      change('queue')
      await refresh()
      if (job.profile) {
        const name = '@'+job.profile.handle
        status(name + (job.state === 'done' ? ' 已备份，可在队列中备份新帖。' :
          job.state === 'blocked' ? ' 需要确认，请查看队列提示。' :
          jobs.some(j => j.id === job.id) ? ' 已在归档队列中。' : ' 已加入博主备份队列。'))
        return
      }
      status(job.state === 'done' ? '这条链接已归档。' : job.state === 'blocked' ? '已在队列中，等确认后可重新排队。' :
        job.state === 'wechat_queued' ? '公众号文章已在队列中，星藏会自动备份。' :
        job.state === 'douyin_queued' ? '抖音图文已在队列中，星藏会自动备份。' :
        jobs.some(j => j.id === job.id) ? '这条链接已在归档队列中。' : '已加入归档队列，等待 Agent 处理。')
    } finally {setQueuing(false)}
  }
  const actions = {close, refresh, status, change, read, info:updates.info, enqueue, queuing, limit, chooseLimit}
  if (!lockReady) return <div id="lockScreen"/>
  if (locked) return <LockScreen onUnlock={() => setLocked(false)}/>
  return <>
    <Shelf hidden={!!article} {...{catalog, view, setView, result, read, displayTime, chinese, change, search, folders, folderList, editFolder}}
      onLock={lockEnabled ? lockNow : null}
      paste={updates.info.desktop !== false && (() => enqueue().catch(e => status(String(e))))} queuing={queuing}
      pending={jobs.filter(j => j.state !== 'done').length} panel={show} version={updates.hint}>
      <Queue {...{jobs,backup,change,read,status,limit,chooseLimit,catalog,displayTime,chinese}}
        find={view.find} tab={view.queueTab || 'all'} choose={queueTab => setView(v => ({...v,queueTab}))} note={note || paused}
        refresh={async () => {await refresh(); setPaused('')}}/>
    </Shelf>
    {article && <Reader key={article.id} rows={result.rows} settings={() => show('settings')}
      {...{article, catalog, read, back, refresh, displayTime, busy, status, folders, editFolder}}/>}
    {folderPanel && <FolderPanel initial={folderPanel} folders={folders} options={folderList}
      apply={applyFolder} close={() => editFolder(null)}/>}
    {panel === 'settings' && <Settings {...{updates, backup, path, language, zone, save, status, close, lockEnabled, autoLock, setAutoLock}}
      onLockChange={enabled => {setLockEnabled(enabled); if (!enabled) setLocked(false)}}/>}
    {panel === 'new' && <Capture {...actions}/>}
    {panel === 'imports' && <Imports {...actions}/>}
    <div role="status" aria-live="polite" id="status">{message}</div>
  </>
}

createRoot(document.getElementById('root')).render(<App/>)
