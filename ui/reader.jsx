import { useLayoutEffect, useRef, useState } from 'react'
import { aiLabel, invoke } from './common'
import { Gallery, groupImages } from './gallery'
import { Icon, Panel } from './controls'

const framePage = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
</head><body><main></main></body></html>`

// The frame and app-owned previews share one scrolling container. Measuring
// slots only on reflow keeps controls aligned without tracking scroll events.
function layoutArticle(doc, onLinks) {
  const frame = doc.defaultView.frameElement
  const viewport = frame.parentElement.parentElement
  const slots = new Map()
  function sync() {
    const height = viewport.clientHeight
    doc.documentElement.style.setProperty('--reader-pad', height * .034 + 'px')
    doc.documentElement.style.setProperty('--reader-image', height * .46 + 'px')
    viewport.style.setProperty('--stage-height', height * .44 + 'px')
    const heights = [...slots].map(([el, slot]) => [slot, el.offsetHeight])
    for (const [slot, h] of heights) slot.style.height = h + 'px'
    const bounds = [...slots].map(([el, slot]) => [el, slot.getBoundingClientRect()])
    frame.style.height = Math.ceil(doc.body.getBoundingClientRect().height) + 'px'
    for (const [el, rect] of bounds) {
      el.style.visibility = rect.width ? 'visible' : 'hidden'
      el.style.left = rect.left + 'px'
      el.style.top = rect.top + 'px'
      el.style.width = rect.width + 'px'
    }
    if (onLinks) {
      const next = []
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href') || ''
        if (!/^https?:\/\//i.test(href) && !/^#p\d+$/.test(href)) continue
        const label = (a.textContent || href).trim()
        const rects = a.getClientRects?.()
        const list = rects?.length ? [...rects] : [a.getBoundingClientRect()]
        for (const r of list) {
          if (r.width >= 2 && r.height >= 2) {
            next.push({href, label, left: r.left, top: r.top, width: r.width, height: r.height})
          }
        }
      }
      onLinks(next)
    }
  }
  let scheduled = 0
  const resize = new ResizeObserver(() => {
    if (!scheduled) scheduled = requestAnimationFrame(() => {
      scheduled = 0
      sync()
    })
  })
  resize.observe(viewport)
  resize.observe(doc.body)
  sync()
  function layout(host, el) {
    slots.set(el,host)
    const rect = host.getBoundingClientRect()
    el.style.top = rect.top + 'px'
    el.style.left = rect.left + 'px'
    el.style.width = rect.width + 'px'
    resize.observe(el)
    resize.observe(host)
    return () => {
      slots.delete(el)
      resize.unobserve(el)
      resize.unobserve(host)
    }
  }
  return {layout, disconnect() {
    cancelAnimationFrame(scheduled)
    resize.disconnect()
  }}
}

function Article({article, displayTime, status, progress}) {
  const scroll = useRef(null)
  useLayoutEffect(() => {
    const area = scroll.current
    function update() {
      const height = area.scrollHeight - area.clientHeight
      const fraction = height > 0 ? Math.min(1, Math.max(0, area.scrollTop / height)) : 0
      progress.current.style.transform = 'scaleX('+fraction+')'
    }
    const resize = new ResizeObserver(update)
    resize.observe(area)
    resize.observe(area.firstElementChild)
    area.addEventListener('scroll', update, {passive:true})
    update()
    return () => {
      area.removeEventListener('scroll', update)
      resize.disconnect()
    }
  }, [progress])
  const [doc, setDoc] = useState(null)
  const [albums, setAlbums] = useState([])
  const [links, setLinks] = useState([])
  function openHref(href) {
    if (/^#p\d+$/.test(href)) doc?.getElementById(href.slice(1))?.scrollIntoView()
    else if (/^https?:\/\//i.test(href)) invoke('open_link', {url:href}).catch(e => status('无法打开链接：' + e, true))
  }
  useLayoutEffect(() => {
    if (!doc) return
    const root = doc.querySelector('main')
    const style = doc.createElement('style')
    style.textContent = article.css + '\n' + article.site_css
    doc.head.append(style)
    // Only the Rust-sanitized view belongs here. Keep it in a scriptless frame.
    doc.documentElement.style.overflow = 'hidden'
    root.innerHTML = article.html
    function follow(event) {
      const link = event.target.closest('a[href]')
      if (!link) return
      event.preventDefault()
      const href = link.getAttribute('href')
      if (/^#p\d+$/.test(href)) doc.getElementById(href.slice(1))?.scrollIntoView()
      else if (/^https?:\/\//i.test(href)) invoke('open_link', {url:href}).catch(e => status(String(e)))
    }
    doc.addEventListener('click', follow)
    const cache = new Map()
    function load(name, avatar = false) {
      const key = (avatar ? 'avatar:' : 'image:') + name
      if (!cache.has(key)) {
        const request = avatar ? invoke('avatar_image', {name}) : invoke('image', {id:article.id, name})
        cache.set(key, request.catch(() => null))
      }
      return cache.get(key)
    }
    const groups = groupImages(root)
    const positioning = layoutArticle(doc, setLinks)
    setAlbums(groups.map((group, key) => ({...group, key, load, layout:positioning.layout})))
    let stopped = false
    const observer = new IntersectionObserver(entries => {
      if (stopped) return
      for (const {target, isIntersecting} of entries) {
        if (!isIntersecting) continue
        observer.unobserve(target)
        const {avatar, local} = target.dataset
        load(avatar || local, !!avatar).then(data => {
          if (stopped) return
          if (data) target.src = data
          else target.alt = '本地图片无法读取'
        })
      }
    }, {rootMargin:'280px'})
    for (const img of root.querySelectorAll('img[data-local],img[data-avatar]')) observer.observe(img)
    return () => {
      stopped = true
      observer.disconnect()
      positioning.disconnect()
      doc.removeEventListener('click', follow)
      style.remove()
    }
  }, [doc, article, status])

  useLayoutEffect(() => {
    for (const time of doc?.querySelectorAll('time[data-archive-time]') || []) {
      time.textContent = displayTime(time.dateTime)
      time.title = '原始时间：' + time.dateTime
    }
  }, [doc, displayTime])
  return <div className="reader-scroll" ref={scroll}><div className="reader-content">
    <iframe id="frame" scrolling="no" sandbox="allow-same-origin" title="离线阅读页" referrerPolicy="no-referrer"
      srcDoc={framePage} onLoad={event => {
        const next = event.currentTarget.contentDocument
        if (next?.querySelector('main')) setDoc(next)
      }}/>
    {albums.map(({key, ...group}) => <Gallery key={key} {...group}/>)}
    {links.map((item, idx) => <a key={idx + ':' + item.href} className="frame-link" href={item.href}
      title={item.href} aria-label={item.label}
      style={{left:item.left+'px', top:item.top+'px', width:item.width+'px', height:item.height+'px'}}
      onClick={e => {e.preventDefault(); openHref(item.href)}}/>)}
  </div></div>
}

function ArticleNav({rows, id, read, busy}) {
  const index = rows.findIndex(s => s.id === id)
  function step(delta, label) {
    const target = index >= 0 && rows[index + delta]
    return <button className="quiet" id={delta < 0 ? 'prevRead' : 'nextRead'} aria-label={label}
      disabled={busy || !target} onClick={() => read(target.id)}
      title={target ? label + ' · ' + target.title : '当前列表没有' + label}>
      <Icon name="next"/>
    </button>
  }
  return <nav className="article-nav" aria-label="切换文章">
    {step(-1, '上一篇')}
    <span aria-live="polite" title="当前列表中的文章">{index < 0 ? '列表外' : (index+1) + ' / ' + rows.length + ' 篇'}</span>
    {step(1, '下一篇')}
  </nav>
}

export function Reader({article, catalog, rows, read, back, refresh, displayTime, settings, busy, status, folders, editFolder}) {
  const progress = useRef(null)
  const menu = useRef(null)
  useLayoutEffect(() => {
    const element = menu.current
    function dismiss(event) {
      if (event.key === 'Escape' && element.open) {
        element.open = false
        element.querySelector('summary').focus()
      } else if (event.type !== 'keydown' && !element.contains(event.target)) element.open = false
    }
    const events = ['keydown','pointerdown','focusin']
    for (const type of events) document.addEventListener(type, dismiss)
    return () => {for (const type of events) document.removeEventListener(type, dismiss)}
  }, [])
  const {id, source_url} = article
  const entry = catalog.find(s => s.id === id)
  const [copying, setCopying] = useState(false)
  const [replies, setReplies] = useState(false)
  const [audit, setAudit] = useState(article.audit)
  const [reviewing, setReviewing] = useState(false)
  const [panel, setPanel] = useState(null)
  const close = () => setPanel(null)
  async function copy() {
    setCopying(true)
    status('正在从本地归档准备图文…', true)
    try {
      const [images, missing] = await invoke('copy_article', {id, replies, preferChinese:!!article.translated})
      status(`已复制${replies?'正文和评论':'正文'}${images?`及 ${images} 张图片`:''}。${missing?`另有 ${missing} 处缺图，已保留文字提示。`:''}`)
    } catch(e) {status('复制失败：'+e, true)}
    finally {setCopying(false)}
  }
  async function review() {
    setReviewing(true)
    try {
      setAudit(await invoke('review_again', {id}))
      await refresh()
    } catch(e) {status(String(e))}
    finally {setReviewing(false)}
  }
  async function save(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    try {
      if (panel === 'category') {
        await invoke('categorize', {id, name:fields.get('category')})
        await refresh()
        status('已保存分类。')
      } else {
        await invoke('style', {id, css:fields.get('css')})
        await read(id, !!article.translated)
        status('已对该站点的全部归档应用样式。')
      }
      close()
    } catch(e) {status(String(e))}
  }
  return <section id="reader">
    <div className="tools">
      <button className="quiet" id="back" disabled={copying} onClick={back}><Icon name="arrow"/>书架</button>
      <ArticleNav {...{rows, id, read}} busy={busy || copying}/>
      <div className="copy-tools">
        <button id="copyArticle" disabled={copying || busy} onClick={copy}><Icon name="copy"/>复制图文</button>
        <label><input type="checkbox" id="copyReplies" checked={replies} disabled={!(entry?.posts > 1) || copying}
          onChange={e => setReplies(e.target.checked)}/>含评论</label>
      </div>
      <button className="quiet" id="readerFolder" disabled={!entry || busy}
        aria-label="移至文件夹" title={folders.names[entry?.folder] || '移至文件夹'} onClick={() => editFolder({mode:'assign',article:entry})}>
        <Icon name="folder"/><span>{folders.names[entry?.folder] || '文件夹'}</span>
      </button>
      {entry?.chinese_title && <button className="quiet" id="toggleLanguage" disabled={busy || copying}
        title={article.translated ? '查看英文原文' : '查看中文译文'} onClick={() => read(id, !article.translated)}>
        <Icon name="language"/>{article.translated ? '看原文' : '看译文'}
      </button>}
      {source_url && <button className="quiet" id="openOriginal" title="打开原文" aria-label="打开原文"
        onClick={() => invoke('open_link', {url:source_url}).catch(e => status('无法打开原文：'+e, true))}>
        <Icon name="external"/><span className="label">打开原文</span>
      </button>}
      <button id="readerSettings" className="quiet" aria-label="设置" title="设置" onClick={settings}><Icon name="gear"/></button>
      <details className="more-tools" ref={menu}>
        <summary aria-label="更多阅读操作" title="更多阅读操作"><Icon name="more"/></summary>
        <div onClick={() => {menu.current.open = false}}>
          <button className="quiet" id="categoryBtn" onClick={() => setPanel('category')}><Icon name="tag"/>更改分类</button>
          <button className="quiet" id="auditBtn" onClick={() => setPanel('audit')}><Icon name="check"/>AI 复核</button>
          <button className="quiet" id="edit" onClick={() => setPanel('style')}><Icon name="filter"/>站点阅读样式</button>
        </div>
      </details>
      <div ref={progress} id="progress" aria-hidden="true"/>
    </div>
    <Article key={article.serial} {...{article, displayTime, status, progress}}/>
    {panel === 'audit' && <Panel id="auditPanel" title="归档复核" close={close}>
      <p id="auditState">{aiLabel(audit?.state)}。已复核 {audit?.reviewed_entries || 0} 条摘录。
        {audit?.model && '模型：' + audit.model + '。'}
        {!!audit?.flagged?.length && '建议查看楼层：' + audit.flagged.join('、') + '。'}
        {audit?.notes?.join('；')}</p>
      <div className="row"><button id="again" disabled={reviewing} onClick={review}>重新复核</button></div>
    </Panel>}
    {panel === 'category' && <Panel id="organize" title="文章分类" close={close}>
      <form onSubmit={save}>
        <label>分类名称<input name="category" id="categoryName" defaultValue={entry?.category} maxLength={32} placeholder="留空恢复原分类"/></label>
        <div className="row"><button id="saveCategory">保存分类</button></div>
      </form>
    </Panel>}
    {panel === 'style' && <Panel id="styler" title="站点阅读样式" close={close}>
      <form onSubmit={save}>
        <p>这份 CSS 对此站点的全部归档有效，只存本机。</p>
        <label>CSS<textarea id="css" name="css" defaultValue={article.site_css} spellCheck="false"/></label>
        <div className="row"><button id="apply">保存样式</button></div>
      </form>
    </Panel>}
  </section>
}
