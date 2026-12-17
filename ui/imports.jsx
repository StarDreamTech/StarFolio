import { useRef, useState } from 'react'
import { Icon, Panel } from './controls'
import { invoke, platformOf } from './common'

export function Queue({jobs, note, refresh, read, status}) {
  const [busy, setBusy] = useState(false)
  const pending = jobs.filter(j => j.state === 'pending').length
  const blocked = jobs.filter(j => j.state === 'blocked').length
  const labels = {pending:'待处理', blocked:'待人工确认', done:'已归档'}
  async function act(job) {
    setBusy(true)
    try {
      if (job.state === 'blocked') await invoke('retry_archive', {id:job.id})
      await refresh()
      if (job.state === 'done') await read(job.snapshot_id)
    } catch(e) {status(String(e), true)}
    finally {setBusy(false)}
  }
  return <section id="queuePanel">
    <h1>归档队列 <span id="queueCount">{!!jobs.length && '（'+pending+' 条待处理，'+blocked+' 条待确认）'}</span></h1>
    <p>链接由已配置的本机 Agent 核对后归档。</p>
    <button className="quiet" id="refreshQueue" onClick={refresh}>刷新状态</button>
    <p role="status">{note || (!jobs.length && '队列为空。尚未配置 Agent 时，链接会留在本机等待。')}</p>
    <ul id="queueItems">{[...jobs].reverse().map(job => <li key={job.id}>
      <span>{labels[job.state]} · {job.url}{job.reason && ' · ' + job.reason}</span>
      {job.state !== 'pending' && <button className="quiet" disabled={busy} onClick={() => act(job)}>
        {job.state === 'done' ? '打开归档' : '重新排队'}
      </button>}
    </li>)}</ul>
  </section>
}

export function Capture({show, change, refresh, status, close, info, enqueue, queuing}) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [link, setLink] = useState('')
  const paste = info.desktop !== false && !link.trim()
  const busy = saving || queuing
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    setError('')
    try {
      const url = form.get('url')
      if (event.nativeEvent.submitter?.id === 'saveLink') {
        setSaving(true)
        const entry = await invoke('save_link', {url, title:form.get('title')})
        await refresh()
        close()
        change(platformOf(entry) || 'all')
        status('已收藏到本机 · '+entry.title)
        return
      }
      await enqueue(paste ? undefined : url)
    } catch(e) {setError(String(e))}
    finally {setSaving(false)}
  }
  return <Panel id="newPanel" title="新建归档" close={close} busy={busy}>
    <form id="capture" onSubmit={submit}>
      <label htmlFor="url">作品或文章链接</label>
      <input id="url" name="url" type="url" placeholder={paste ? '留空可直接从剪贴板入队' : 'https://…'}
        required={!paste} autoComplete="off" value={link} onChange={e => {setLink(e.target.value); setError('')}}/>
      <label htmlFor="linkTitle">收藏标题（可选）</label>
      <input id="linkTitle" name="title" placeholder="给这条链接起个名字" maxLength={300}/>
      <p>加入队列后由本机 Agent 处理。收藏链接只保存网址和标题。</p>
      <div className="row">
        <button id="save" type="submit" disabled={busy}>
          {queuing ? '正在入队…' : paste ? '粘贴链接并加入归档队列' : '加入归档队列'}
        </button>
        <button className="quiet" id="saveLink" type="submit" disabled={busy || !link.trim()}>收藏链接</button>
        <button type="button" className="quiet" id="newX" disabled={busy} onClick={() => show('profile')}>备份 X 博主</button>
      </div>
      <p id="captureError" role="alert">{error}</p>
    </form>
  </Panel>
}

export function Profile({show, close, info, backup, start, initial}) {
  const [handle, setHandle] = useState(backup?.handle || initial)
  const [note, setNote] = useState('')
  function run(direct) {
    const match = handle.trim().match(/^(?:https:\/\/(?:www\.)?(?:x|twitter)\.com\/|@)?(\w{1,20})\/?$/i)
    if (!match) return setNote('请输入 @账号或完整的 X 主页链接。')
    if (!direct) return invoke('open_link', {url:'https://x.com/'+match[1]}).catch(e => setNote(String(e)))
    setNote('')
    start(match[1], direct).catch(e => setNote(String(e)))
  }
  return <Panel id="profilePanel" title="备份 X 博主" close={close}>
    <form id="profileForm" onSubmit={e => {
      e.preventDefault()
      if (!backup) run(info.ego && Number(new FormData(e.currentTarget).get('limit')))
    }}>
      <label htmlFor="handle">博主账号或公开主页链接</label>
      <input id="handle" value={handle} onChange={e => setHandle(e.target.value)} disabled={!!backup}
        placeholder="@账号或 https://x.com/…" required autoComplete="off"/>
      {info.ego && <div id="direct">
        <p>通过本机 EgoLite 打开主页和原帖，保存近期可见的原文、配图和回复。只处理新帖，遇到访问限制会停止。</p>
        <div className="row">
          <select id="batchSize" name="limit" defaultValue={backup?.limit} disabled={!!backup} aria-label="每次最多备份">
            {[5,10,20,40].map(n => <option value={n} key={n}>最多 {n} 篇</option>)}
          </select>
          <button id="runBackup" disabled={!!backup}>开始备份</button>
        </div>
      </div>}
    </form>
    <p id="profileNote" role="status">{backup ? '正在备份 @'+backup.handle+'，可以关闭此面板继续阅读。请保持星藏运行。' : note}</p>
    <h3>手动导出</h3>
    <p>将星藏书签拖到书签栏，在公开主页或原帖记录可见内容，保存 JSON 后导入。每批最多 200 篇。</p>
    <div className="row">
      <button id="bookmark" className="quiet" onClick={() => invoke('open_bookmark').catch(e => setNote(String(e)))}>备份书签 ↗</button>
      <button id="openProfile" className="quiet" onClick={() => run(false)}>打开主页 ↗</button>
      <button id="profileImport" onClick={() => show('imports')}>导入备份</button>
    </div>
  </Panel>
}

async function importFile(file, source) {
  if (file.size > 16*1024*1024) throw Error('文件超过 16 MiB')
  const content = await file.text()
  const data = content.trimStart().startsWith('{') ? JSON.parse(content) : null
  if (data?.format === 'starfolio.media.v1') throw Error('请用「选择目录」导入包含 media.json 和封面的整个目录。')
  if (data?.format === 'starfolio.x-profile.v1') {
    const r = await invoke('import_profile', {content})
    return {section:'x', message:`@${r.handle} · 新增 ${r.added} 篇，已有 ${r.skipped} 篇，缺图 ${r.missing_images} 处`}
  }
  if (data?.source?.type === 'x') throw Error('请选择「选择目录」并导入整个博主文件夹。')
  const url = data?.url || source.trim()
  if (!url) throw Error('请填写原文链接，再选择文件。')
  const s = await invoke('import_file', {url, content})
  return {id:s.id, message:'归档已导入。'}
}

export function Imports({close, info, refresh, status, read, change}) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const input = useRef(null)
  const source = useRef(null)
  async function run(file) {
    if (busy) return
    setBusy(true)
    setNote('正在读取备份，请稍候…')
    try {
      let result
      if (file) result = await importFile(file, source.current.value)
      else {
        const message = await invoke('import_directory')
        if (!message) return setNote('')
        result = {message, section:message.startsWith('@') ? 'x' : 'all'}
      }
      await refresh()
      close()
      change(result.section || 'all')
      status(result.message)
      if (result.id) await read(result.id)
    } catch(e) {
      setNote('导入未完成，可修正后重试。'+e)
      await refresh()
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  return <Panel id="imports" title="导入归档" close={close} busy={busy}>
    <label htmlFor="origin">原文链接（导入 HTML 时必填）</label>
    <input id="origin" type="url" placeholder="https://…" ref={source}/>
    <p>支持 HTML、单帖与博主备份 JSON，最大 16 MiB。会尝试下载配图。</p>
    <input type="file" id="file" ref={input} accept=".html,.htm,.json" hidden
      onChange={e => {if (e.target.files[0]) run(e.target.files[0])}}/>
    <button id="pickFile" disabled={busy} onClick={() => input.current.click()}><Icon name="post"/>选择文件</button>
    {info.desktop !== false && <>
      <h3>导入媒体收藏或旧备份</h3>
      <p>选择含 media.json 和封面的收藏目录、X 博主目录或含 catalog.json 的星藏资料集。仅使用本地文件，可重复导入。</p>
      <button className="quiet" id="pickFolder" disabled={busy} onClick={() => run()}><Icon name="folder"/>选择目录</button>
    </>}
    <p id="importState" role="status">{note}</p>
  </Panel>
}
