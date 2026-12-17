import {useState} from 'react'
import {Icon, Panel} from './controls'

export const unfiled = '__unfiled'
export const emptyFolders = {names:{}, articles:{}}

export function folderOptions(folders, catalog) {
  const counts = new Map()
  for (const s of catalog) {
    const id = folders.articles[s.id] || unfiled
    counts.set(id, (counts.get(id) || 0) + 1)
  }
  const entries = Object.entries(folders.names).sort((a,b) => a[1].localeCompare(b[1], 'zh-CN'))
  return [[unfiled, '未分文件夹'], ...entries].map(([id,name]) => ({id,name,count:counts.get(id) || 0}))
}

export function FolderNav({options, selected, select, edit}) {
  return <div id="folderNav">
    <div className="folder-heading"><h3>文件夹</h3>
      <button aria-label="管理文件夹" title="管理文件夹" onClick={() => edit({mode:'manage'})}><Icon name="more"/></button>
      <button aria-label="新建文件夹" title="新建文件夹" onClick={() => edit({mode:'create'})}><Icon name="plus"/></button>
    </div>
    {options.map(({id,name,count}) => <button key={id} title={name} aria-pressed={selected === id}
      onClick={() => select(selected === id ? '' : id)}>
      <Icon name={id === unfiled ? 'inbox' : 'folder'}/><b>{name}</b><span>{count}</span>
    </button>)}
  </div>
}

export function FolderPanel({initial, folders, options, apply, close}) {
  const article = initial.article
  const [mode, setMode] = useState(initial.mode)
  const [id, setId] = useState(article?.folder || '')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const titles = {assign:'移至文件夹', create:'新建文件夹', manage:'管理文件夹', rename:'重命名文件夹', remove:'删除文件夹'}
  const back = article ? 'assign' : 'manage'
  function open(next, folder = '') {
    setError('')
    setId(folder)
    setName(folders.names[folder] || '')
    setMode(next)
  }
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await apply({type:mode, name:name.trim(), article:article?.id, id:id || null})
      close()
    } catch (e) {setError(String(e))}
    finally {setBusy(false)}
  }
  return <Panel key={mode} id="folderPanel" title={titles[mode]} close={close} busy={busy}>
    {article && <p className="folder-article">{article.title}</p>}
    {mode === 'manage' ? <>
      {options.length === 1 && <p>还没有文件夹。创建后，可以从书架或阅读页整理文章。</p>}
      {options.slice(1).map(folder => <div className="folder-line" key={folder.id}>
        <Icon name="folder"/><b title={folder.name}>{folder.name}</b><small>{folder.count} 篇</small>
        <button className="quiet" onClick={() => open('rename',folder.id)}>重命名</button>
        <button className="quiet danger" onClick={() => open('remove',folder.id)}>删除</button>
      </div>)}
      <button id="newFolder" onClick={() => open('create')}><Icon name="plus"/>新建文件夹</button>
    </> : <form onSubmit={submit}>
      {mode === 'assign' ? <>
        <label>目标文件夹<select id="destination" value={id} onChange={e => setId(e.target.value)}>
          <option value="">未分文件夹</option>
          {options.slice(1).map(f => <option value={f.id} key={f.id}>{f.name}</option>)}
        </select></label>
        <button type="button" className="quiet" id="newFolder" onClick={() => open('create')}>
          <Icon name="plus"/>新建文件夹
        </button>
      </> : mode === 'remove' ?
        <p>删除「{folders.names[id]}」后，其中的 {options.find(f => f.id === id)?.count} 篇文章将回到「未分文件夹」。文章和原分类会保留。</p> :
        <label>文件夹名称<input id="folderName" required maxLength={48} placeholder="例如：Threads 选题"
          value={name} onChange={e => setName(e.target.value)}/></label>}
      {error && <p role="alert">{error}</p>}
      <div className="row">
        <button type="button" className="quiet" disabled={busy}
          onClick={() => mode === initial.mode ? close() : open(back, article?.folder)}>取消</button>
        <button id="saveFolder" className={mode === 'remove' ? 'danger' : ''} disabled={busy ||
          (mode === 'assign' && (article.folder || '') === id) ||
          (['create','rename'].includes(mode) && !name.trim())}>
          {mode === 'remove' ? '确认删除' : mode === 'assign' && !id ? '移出文件夹' :
            mode === 'create' ? (article ? '创建并移入' : '创建') : '保存'}
        </button>
      </div>
    </form>}
  </Panel>
}
