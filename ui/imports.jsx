import { useRef, useState } from 'react'
import { Icon, Panel } from './controls'
import { invoke, platformOf } from './common'

function ProfileLimit({limit,chooseLimit,id='batchSize'}) {
  return <label className="profile-limit">
    X 博主每次备份
    <select id={id} aria-label="每次最多备份" value={limit}
      onChange={e => chooseLimit(Number(e.target.value))}>
      {[5,10,20,40].map(n => <option value={n} key={n}>最多 {n} 篇</option>)}
    </select>
  </label>
}

export function Queue({jobs, note, refresh, read, status, backup, change, limit, chooseLimit}) {
  const [busy, setBusy] = useState(false)
  const pending = jobs.filter(j => ['pending','profile_queued','wechat_queued','douyin_queued'].includes(j.state)).length
  const blocked = jobs.filter(j => j.state === 'blocked').length
  const labels = {pending:'待处理', profile_queued:'等待备份', wechat_queued:'等待备份', douyin_queued:'等待备份', blocked:'待人工确认', done:'已归档'}
  async function retry(job) {
    setBusy(true)
    try {
      await invoke('retry_archive', {id:job.id, limit})
      await refresh()
    } catch(e) {status(String(e), true)}
    finally {setBusy(false)}
  }
  return <section id="queuePanel">
    <div className="heading">
      <h1>归档队列 <span id="queueCount">{!!jobs.length && '（'+pending+' 条待处理，'+blocked+' 条待确认）'}</span></h1>
      <button className="quiet" id="refreshQueue" onClick={refresh}>刷新状态</button>
    </div>
    <div className="queue-info">
      <div>星藏通过 EgoLite 自动备份公众号文章和 X 博主的近期新帖。<br/>其他链接由已配置的本机 Agent 处理。</div>
      {jobs.some(j => j.profile) && <ProfileLimit id="queueLimit" {...{limit,chooseLimit}}/>}
    </div>
    <p role="status">{note || (!jobs.length && '队列为空，复制链接后点击上方的粘贴按钮。')}</p>
    <ul id="queueItems">{[...jobs].reverse().map(job => {
      const {profile, state, id, url} = job
      const running = backup?.id === id
      const wechat = platformOf(job) === 'wechat'
      const douyin = platformOf(job) === 'douyin'
      const title = profile ? 'X 博主 · @'+profile.handle : wechat ? '公众号 · '+url : douyin ? '抖音图文 · '+url : url
      return <li key={id}>
        <div className="job-body">
          <strong>{title}</strong>
          <div className="job-meta">
            <span className={running ? 'running' : state}>{running ? '正在备份' : labels[state]}</span>
            {profile && ' · 最多 '+profile.limit+' 篇'}
            {(job.reason || job.report) && ' · '+(job.reason || job.report)}
          </div>
        </div>
        <div className="job-actions">
          {(profile || wechat || douyin) && state === 'blocked' && <button className="quiet" onClick={() =>
            invoke('open_link',{url}).catch(e => status(String(e)))}>{(wechat || douyin) ? '打开原文 ↗' : '打开主页 ↗'}</button>}
          {state === 'done' && <button className="quiet" onClick={() => profile ?
            change('x',{find:'@'+profile.handle}) : read(job.snapshot_id)}>{profile ? '查看帖子' : '打开归档'}</button>}
          {(state === 'blocked' || (profile && state === 'done')) && <button className="quiet" disabled={busy}
            onClick={() => retry(job)}>{state === 'done' ? '备份新帖' : '重新排队'}</button>}
        </div>
      </li>
    })}</ul>
  </section>
}

export function Capture({change, refresh, status, close, info, enqueue, queuing, limit, chooseLimit}) {
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [link, setLink] = useState('')
  const paste = info.desktop !== false && !link.trim()
  const account = link.trim().startsWith('@')
  const busy = saving || queuing
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    setError('')
    try {
      const url = form.get('url').trim()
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
      <label htmlFor="url">公众号文章、作品链接、X 博主主页或 @账号</label>
      <input id="url" name="url" type="text" spellCheck="false" autoCapitalize="off" placeholder={paste ? '留空可直接从剪贴板入队' : 'https://… 或 @账号'}
        required={!paste} autoComplete="off" value={link} onChange={e => {setLink(e.target.value); setError('')}}/>
      {platformOf({url:link}) === 'wechat' ? <p>星藏通过 EgoLite 备份这篇公众号文章的正文和配图，完成后可离线阅读。</p> : <>
        <ProfileLimit {...{limit,chooseLimit}}/>
        <p>星藏通过 EgoLite 自动备份微信公众号文章和 X 博主的近期新帖。其他链接交给本机 Agent 处理。</p>
      </>}
      <div className="row">
        <button id="save" type="submit" disabled={busy}>
          {queuing ? '正在入队…' : paste ? '粘贴链接并加入归档队列' : '加入归档队列'}
        </button>
      </div>
      <p id="captureError" role="alert">{error}</p>
      <div className="bookmark-row">
        <input id="linkTitle" name="title" aria-label="收藏标题（可选）" placeholder="收藏标题（可选）" maxLength={300}/>
        <button className="quiet" id="saveLink" type="submit" disabled={busy || !link.trim() || account}>收藏链接</button>
      </div>
    </form>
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
    <button id="bookmark" className="quiet" disabled={busy} onClick={() => invoke('open_bookmark')
      .catch(e => setNote(String(e)))}>X 备份书签 ↗</button>
    {info.desktop !== false && <>
      <h3>导入媒体收藏或旧备份</h3>
      <p>选择含 media.json 和封面的收藏目录、X 博主目录或含 catalog.json 的星藏资料集。仅使用本地文件，可重复导入。</p>
      <button className="quiet" id="pickFolder" disabled={busy} onClick={() => run()}><Icon name="folder"/>选择目录</button>
    </>}
    <p id="importState" role="status">{note}</p>
  </Panel>
}
