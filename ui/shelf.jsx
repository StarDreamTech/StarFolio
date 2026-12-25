import { useEffect, useMemo, useRef, useState } from 'react'
import { aiLabel, invoke, isX, pageSize, platforms } from './common'
import { Icon } from './controls'
import { FolderNav, unfiled } from './folders'

const sections = {all:'全部归档', article:'文章与讨论', queue:'归档队列'}
const isArticle = s => !isX(s) && !s.media
const authorKey = s => s.author?.key || '__unknown_author'
const labels = {category:'分类', site:'域名', author:'作者', tag:'标签'}
export function newView(section = 'all', filter = {}) {
  return {section, find:'', category:'', site:'', author:'', tag:'', folder:'',
    sort:section === 'x' ? 'published' : 'saved', page:1, ...filter}
}

export function filtered(catalog, view) {
  const {section, find, category, site, tag, author, sort} = view
  const query = find.trim().toLocaleLowerCase()
  const candidates = catalog.filter(s => {
    if (platforms[section] && s.platform !== section || section === 'article' && !isArticle(s)) return false
    if (view.folder && (s.folder || unfiled) !== view.folder) return false
    if ((category && category !== s.category) || (site && site !== s.site)) return false
    const tags = s.tags || []
    if (tag && (tag === '__untagged' ? tags.length : !tags.includes(tag))) return false
    return !query || [s.title, s.chinese_title, s.author?.label, s.site, s.url, s.category, s.image_text, ...tags]
      .join(' ').toLocaleLowerCase().includes(query)
  })
  const authors = new Map()
  for (const s of candidates) {
    const key = authorKey(s)
    if (!authors.has(key)) authors.set(key, {key, label:s.author?.label || '未记录作者', count:0})
    authors.get(key).count++
  }
  if (author && !authors.has(author)) {
    const s = catalog.find(s => authorKey(s) === author)
    if (s) authors.set(author, {key:author, label:s.author?.label || '未记录作者', count:0})
  }
  const options = [...authors.values()].sort((a,b) =>
    Number(a.key === '__unknown_author') - Number(b.key === '__unknown_author') ||
    b.count - a.count || a.label.localeCompare(b.label,'zh-CN'))
  const rows = author ? candidates.filter(s => authorKey(s) === author) : candidates
  if (sort === 'published' || sort === 'oldest') rows.sort((a,b) => {
    const left = Date.parse(a.published), right = Date.parse(b.published)
    if (!Number.isFinite(left) || !Number.isFinite(right)) return Number(isNaN(left)) - Number(isNaN(right))
    return (left - right) * (sort === 'oldest' ? 1 : -1)
  })
  if (sort === 'replies') rows.sort((a,b) => b.posts - a.posts)
  if (sort === 'likes') rows.sort((a,b) => (b.media?.likes ?? -1) - (a.media?.likes ?? -1))
  if (sort === 'saved') rows.sort((a,b) => b.saved.localeCompare(a.saved) ||
    (a.media?.position ?? 0) - (b.media?.position ?? 0))
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  return {rows, options, pages, page:Math.min(view.page, pages)}
}

const portraits = new Map()
function Portrait({entry}) {
  const name = entry.avatar_file
  const [src, setSrc] = useState(null)
  useEffect(() => {
    if (!name) return
    if (!portraits.has(name)) {
      if (portraits.size >= 80) portraits.delete(portraits.keys().next().value)
      portraits.set(name, invoke('avatar_image', {name}).catch(() => null))
    }
    let stopped = false
    portraits.get(name).then(data => {if (!stopped) setSrc(data)})
    return () => {stopped = true}
  }, [name])
  return <span className={'portrait' + (isX(entry) ? ' social' : '')}>
    {src ? <img alt="" src={src} onError={() => setSrc(null)}/> :
      <Icon name={entry.platform || (entry.kind === '本机图片' ? 'image' : 'post')}/>}
  </span>
}

function Cover({entry}) {
  const {id, media} = entry
  const [src, setSrc] = useState(null)
  useEffect(() => {
    if (!media?.cover) return
    let active = true
    invoke('image',{id,name:media.cover}).then(value => {if (active) setSrc(value)}).catch(() => {})
    return () => {active = false}
  }, [id,media?.cover])
  return <span className="cover">
    {src ? <img alt="" src={src} onError={() => setSrc(null)}/> : <Icon name={entry.platform || 'post'}/>}
    <span>{entry.category || entry.kind}</span>
  </span>
}

function Card({entry:s, displayTime, chinese, byDate, read, folderName, editFolder, grid}) {
  const date = byDate
    ? (Number.isFinite(Date.parse(s.published)) ? '发布于 ' + displayTime(s.published).slice(0,16) : '发布时间未记录')
    : '归档于 ' + displayTime(s.saved)?.slice(0,16)
  const tags = (s.tags || []).map(x => '#' + x)
  const title = [s.site, s.author?.label, '归档于 ' + displayTime(s.saved), s.posts+' 条', s.images+' 张图片',
    aiLabel(s.ai_state), s.category, ...tags].filter(Boolean).join(' · ')
  const missing = [s.missing_images ? s.missing_hint || '缺 '+s.missing_images+' 张图' : '',
    s.missing_posts ? '缺 '+s.missing_posts+' 条内容' : ''].filter(Boolean).join(' · ')
  return <div className="card-row">
    <button className="card" title={title} onClick={() => read(s.id)}>
    <strong>{(chinese && s.chinese_title) || s.title}</strong>
    {grid ? <span className="by"><span>{s.author?.label || s.site}</span>
      <time>{displayTime(s.published || s.saved)?.slice(0,10)}</time></span> :
      <span className="by">{folderName && <span className="folder-label">{folderName} · </span>}
        {[s.author?.label, s.site, date, ...tags.slice(0,2)].filter(Boolean).join('  ·  ')}</span>}
    {grid ? <Cover entry={s}/> : <Portrait key={s.avatar_file} entry={s}/>}
    <span className="stats">
      {missing && <em>{missing}</em>}
      {s.media?.likes != null && <><Icon name="heart"/>{s.media.likes.toLocaleString('zh-CN')}</>}
      {!!s.images && !grid && <><Icon name="image"/>{s.images}</>}
      {s.posts > 1 && <><Icon name="message"/>{s.posts-1}</>}
    </span>
    </button>
    <button className={'file-action quiet' + (folderName ? ' filed' : '')}
      aria-label={'移至文件夹 · '+s.title} title={folderName ? '当前文件夹 · '+folderName : '移至文件夹'}
      onClick={() => editFolder({mode:'assign',article:s})}><Icon name="folder"/></button>
  </div>
}

function groups(rows, key) {
  const map = new Map()
  for (const s of rows) {
    const value = key === 'author' ? s.author?.key : s.category
    if (!value) continue
    if (!map.has(value)) map.set(value, {value, s, n:0})
    map.get(value).n++
  }
  return [...map.values()].sort((a,b) => b.n - a.n)
}

function Sidebar({catalog, view, change, pending, version, settings, folderList, editFolder, onLock}) {
  const x = catalog.filter(isX)
  const {section} = view
  const authors = groups(x, 'author')
  function group({s, value, n}, author) {
    const key = author ? 'author' : 'category'
    const label = author ? s.author.label : value
    return <button key={value} title={label} aria-pressed={view[key] === value}
      onClick={() => change(author ? 'x' : 'all', {[key]:value})}>
      {author ? <Portrait key={s.avatar_file} entry={s}/> : <Icon name="tag"/>}
      <b>{label}</b><span>{n}</span>
    </button>
  }
  return <aside>
    <div className="brand"><img src="logo.png" alt=""/>星藏 <small>StarFolio</small></div>
    <nav aria-label="书架" id="sections">
      {Object.keys(sections).map((key, i) =>
        <button key={key} id={key + 'Btn'} aria-pressed={section === key} onClick={() => change(key)}>
          <Icon name={['shelf','post','queue'][i]}/>{sections[key]}
          <span id={['total','articles','pending'][i]}>{[catalog.length, catalog.filter(isArticle).length, pending][i]}</span>
        </button>)}
    </nav>
    <div className="subnav">
      <FolderNav options={folderList} selected={view.folder}
        select={folder => change(platforms[section] ? section : 'all',{folder,find:view.find,sort:view.sort})} edit={editFolder}/>
      {!!authors.length && <h3>{section === 'x' ? '全部博主' : '常读博主'}</h3>}
      <div id="authors">{authors.slice(0, section === 'x' ? Infinity : 5).map(a => group(a,true))}</div>
      <h3>分类</h3><div id="categories">{groups(catalog,'category').map(c => group(c,false))}</div>
    </div>
    <footer>
      {onLock && <button id="quickLockBtn" title="立即锁屏 (⌘L)" onClick={onLock}><Icon name="lock"/>锁定<span>⌘L</span></button>}
      <button id="aboutBtn" title="设置 (⌘,)" onClick={settings}><Icon name="gear"/>设置<span id="versionHint">{version}</span></button>
      <small className="local">仅存本机</small>
    </footer>
  </aside>
}

export function Shelf({hidden, catalog, view, setView, result, read, displayTime, chinese, change,
                       search, panel, version, pending, children, folders, folderList, editFolder, paste, queuing, onLock}) {
  const {rows, options, page, pages} = result
  const {section, sort} = view
  const platform = platforms[section]
  const grid = section === 'douyin' || section === 'bilibili'
  const totals = useMemo(() => {
    const counts = {}
    for (const s of catalog) {
      if (view.folder && (s.folder || unfiled) !== view.folder) continue
      if (s.platform) counts[s.platform] = (counts[s.platform] || 0)+1
    }
    return counts
  }, [catalog,view.folder])
  const [filters, setFilters] = useState(false)
  const [jump, setJump] = useState('')
  const title = useRef(null)
  const facets = Object.keys(labels)
  const selected = facets.filter(k => view[k]).length + Number(!!view.folder)
  const currentFolder = folderList.find(f => f.id === view.folder)
  useEffect(() => {setFilters(!!selected && matchMedia('(max-width:690px)').matches)}, [section])
  const values = useMemo(() => {
    const values = {}
    for (const k of ['category','site','tag']) {
      values[k] = [...new Set(catalog.flatMap(x => k === 'tag' ? (x.tags || []) : [x[k]]).filter(Boolean))].sort((a,b) => a.localeCompare(b))
    }
    return values
  }, [catalog])
  const start = (page-1)*pageSize, end = Math.min(start+pageSize, rows.length)
  const posts = section === 'x' ? rows.filter(isX) : []
  const count = new Set(posts.map(authorKey)).size
  function update(changes) {setView({...view, page:1, ...changes})}
  function turn(next) {
    const clamped = Math.max(1, Math.min(pages, Number(next) || 1))
    if (clamped === page) return
    update({page:clamped})
    title.current.focus({preventScroll:true})
    window.scrollTo(0,0)
  }
  function pageItems() {
    if (pages <= 7) return Array.from({length:pages}, (_, i) => i + 1)
    const set = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2])
    if (page <= 4) for (let i = 1; i <= 5; i++) set.add(i)
    if (page >= pages - 3) for (let i = pages - 4; i <= pages; i++) set.add(i)
    const nums = [...set].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b)
    const out = []
    for (let i = 0; i < nums.length; i++) {
      if (i > 0 && nums[i] - nums[i - 1] > 1) out.push('…' + i)
      out.push(nums[i])
    }
    return out
  }
  function submitJump(e) {
    e.preventDefault()
    const n = parseInt(jump, 10)
    if (!Number.isFinite(n)) return
    setJump('')
    turn(n)
  }
  return <main id="library" hidden={hidden}>
    <Sidebar {...{catalog, view, change, version, pending, folderList, editFolder, onLock}} settings={() => panel('settings')}/>
    <div className="content">
      <div className="topbar">
        <label className="search"><Icon name="search"/>
          <input ref={search} type="search" id="find" placeholder="搜索标题、博主、标签…" aria-label="搜索归档"
            value={view.find} disabled={section === 'queue'} onChange={e => update({find:e.target.value})}/>
          <kbd>⌘ K</kbd>
        </label>
        <button className="quiet" id="importBtn" onClick={() => panel('imports')}><Icon name="import"/>导入</button>
        <button id="addBtn" className={paste ? 'quiet' : ''} disabled={queuing} onClick={() => panel('new')}><Icon name="plus"/>新建归档</button>
        {paste && <button id="pasteQueue" disabled={queuing} onClick={paste} title="粘贴链接并加入归档队列" aria-label="粘贴链接并加入归档队列">
          <Icon name="paste"/>{queuing ? '正在入队…' : <>粘贴<span>链接并加入归档队列</span><b>入队</b></>}
        </button>}
      </div>
      {section === 'queue' ? children : <section id="shelf">
        <div className="heading">
          <h1 id="shelfTitle" tabIndex={-1} ref={title} title={currentFolder?.name}>
            {platform ? platform+' 收藏' : currentFolder && section === 'all' ? currentFolder.name : sections[section]}</h1>
          <select id="sort" aria-label="排序" value={sort} onChange={e => update({sort:e.target.value})}>
            <option value="saved">最近归档</option><option value="published">最新发布</option>
            <option value="oldest">最早发布</option><option value="replies">回复最多</option>
            {rows.some(s => s.media?.likes != null) || sort === 'likes' ? <option value="likes">点赞最多</option> : null}
          </select>
          <button className="quiet" id="filterBtn" aria-expanded={filters} aria-controls="filters" onClick={() => setFilters(!filters)}>
            <Icon name="filter"/>筛选{selected > 0 && ' · ' + selected}
          </button>
        </div>
        <nav className="platforms" aria-label="按平台筛选">
          {Object.entries(platforms).map(([key,label]) => <button key={key} id={key+'Btn'}
            className={'quiet platform '+key} aria-pressed={key === section} title={key === section ? '取消平台筛选' : '筛选'+label}
            onClick={() => change(section === key ? 'all' : key, {folder:view.folder,find:view.find})}>
            <Icon name={key}/>{label}<span id={key+'Count'}>{totals[key] || 0}</span>
          </button>)}
        </nav>
        <div className="filters" id="filters" hidden={!filters}>
          <select id="folderFilter" aria-label="文件夹" value={view.folder}
            onChange={e => update({folder:e.target.value})}>
            <option value="">全部文件夹</option>
            {folderList.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <button className="quiet" onClick={() => editFolder({mode:'manage'})}>管理文件夹</button>
          {facets.map(key => <select key={key} id={key} aria-label={labels[key]} value={view[key]}
            onChange={e => update({[key]:e.target.value, ...(key === 'site' ? {author:''} : {})})}>
            <option value="">全部{labels[key]}</option>
            {key === 'tag' && <option value="__untagged">暂无 AI 标签</option>}
            {key === 'author'
              ? options.map(a => <option key={a.key} value={a.key}>{a.label} · {a.count} 篇</option>)
              : values[key].map(v => <option key={v} value={v}>{v}</option>)}
          </select>)}
          <button className="quiet" id="clearFilters" onClick={() => update(newView(section,{sort}))}>清除筛选</button>
        </div>
        {currentFolder && section !== 'all' && <button className="quiet folder-chip" onClick={() => update({folder:''})}
          title="取消文件夹筛选"><Icon name="folder"/>{currentFolder.name}<Icon name="close"/></button>}
        {section === 'x' && <div id="xPanel">
          <div><b id="xTitle">{count === 1 ? posts[0].author?.label || '未署名' : count + ' 位博主'}</b>
            <p id="xStats">{posts.length} 篇主帖 · {posts.reduce((a,s) => a+Math.max(0,s.posts-1),0).toLocaleString()} 条回复 · {posts.reduce((a,s) => a+s.images,0)} 张图片</p>
          </div>
          <small>{paste ? '复制博主主页或 @账号，点上方按钮入队' : '在「新建归档」中填写博主主页或 @账号'}</small>
        </div>}
        <small id="count" aria-live="polite">{rows.length ? '显示第 '+(start+1)+'–'+end+' 篇 · ' : ''}匹配 {rows.length} 篇 / 全部 {catalog.length} 篇</small>
        <div id="items" className={grid && rows.length ? 'media-grid '+section : ''}>
          {rows.slice(start,end).map(s => <Card key={s.id} entry={s} grid={grid} byDate={['published','oldest'].includes(sort)}
            folderName={folders.names[s.folder]} {...{displayTime,chinese,read,editFolder}}/>)}
          {!rows.length && (platform && !selected && !view.find ? <div className="empty-platform">
            <Icon name={section}/><p>还没有{platform}收藏</p>
            <button onClick={() => panel('new')}>收藏链接</button>
            <button className="quiet" onClick={() => panel('imports')}>导入备份</button>
          </div> : catalog.length ? '没有符合这些条件的归档。' : '书架还空着。粘贴第一篇文章的链接开始。')}
        </div>
        <nav id="pager" aria-label="书架分页" hidden={pages === 1}>
          <button className="quiet" id="prevPage" aria-controls="items" disabled={page <= 1} onClick={() => turn(page-1)}>上一页</button>
          <div className="page-nums" role="group" aria-label="页码">
            {pageItems().map(item => typeof item === 'string'
              ? <span key={item} className="page-gap" aria-hidden="true">…</span>
              : <button key={item} type="button" className={'page-num ' + (item === page ? 'current' : 'quiet')}
                  aria-current={item === page ? 'page' : undefined} onClick={() => turn(item)}>{item}</button>)}
          </div>
          <button className="quiet" id="nextPage" aria-controls="items" disabled={page >= pages} onClick={() => turn(page+1)}>下一页</button>
          <span id="pageNumber" className="page-meta" aria-live="polite">第 {page} / {pages} 页</span>
          <form className="page-jump" onSubmit={submitJump}>
            <label htmlFor="jumpPage">跳至</label>
            <input id="jumpPage" type="number" min={1} max={pages} inputMode="numeric"
              placeholder={String(page)} value={jump} onChange={e => setJump(e.target.value)} aria-label="跳转页码"/>
            <button type="submit" className="quiet" id="jumpPageBtn" disabled={!jump.trim()}>跳转</button>
          </form>
        </nav>
      </section>}
    </div>
  </main>
}
