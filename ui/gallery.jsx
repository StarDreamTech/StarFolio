import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

// Keep a slot at each original image position in the scriptless article.
// WebKit blocks click handlers inside that frame, including React portals.
export function groupImages(root) {
  const groups = []
  const title = root.querySelector('header h1')?.textContent.trim()
  const first = root.querySelector('.post .body > p:first-child')
  if (first && first.textContent.trim() === title && !first.childElementCount &&
      first.nextElementSibling?.matches('img.illustration')) first.hidden = true

  for (const image of root.querySelectorAll('.body img.illustration[data-local]')) {
    if (!root.contains(image) || image.closest('a')) continue
    const host = root.ownerDocument.createElement('figure')
    host.className = 'album-slot'
    image.before(host)
    const images = []
    let node = image
    while (node?.matches?.('img.illustration[data-local]')) {
      images.push({name: node.dataset.local, alt: node.alt})
      const next = node.nextSibling
      node.remove()
      node = next
      while (node?.nodeType === 3 && !node.textContent.trim()) node = node.nextSibling
    }
    host.setAttribute('aria-hidden', 'true')
    groups.push({host, images})
  }
  return groups
}

function Steps({index, count, select}) {
  if (count < 2) return null
  return <>
    <span className="album-index" aria-live="polite">{index + 1} / {count}</span>
    <button className="album-step prev" aria-label="上一张" title="上一张"
      disabled={index === 0} onClick={() => select(index - 1)}>‹</button>
    <button className="album-step next" aria-label="下一张" title="下一张"
      disabled={index === count - 1} onClick={() => select(index + 1)}>›</button>
  </>
}

function Photo({src, alt, close}) {
  const full = useRef(null)
  const [point, setPoint] = useState(null)
  useLayoutEffect(() => {
    if (!point) return
    const box = full.current
    box.scrollLeft = point.x * box.firstChild.offsetWidth - box.clientWidth / 2
    box.scrollTop = point.y * box.firstChild.offsetHeight - box.clientHeight / 2
  }, [point])
  function zoom(event) {
    if (event.detail && event.target === full.current) return close()
    if (!src || point) return setPoint(null)
    const rect = full.current.firstChild.getBoundingClientRect()
    setPoint(event.detail ? {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height
    } : {x: .5, y: .5})
  }
  return <button ref={full} className={'album-full' + (point ? ' actual' : '')}
    onClick={zoom} aria-label={point ? '适合窗口' : '查看原尺寸'}>
    <img className="album-original" src={src} alt={alt}/>
  </button>
}

function Lightbox({close, src, alt, index, count, select, onKeyDown}) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const el = dialog.current
    el.showModal()
    el.querySelector('.album-close').focus()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog ref={dialog} className="album-overlay" aria-label="查看大图"
      onCancel={close} onKeyDown={onKeyDown}>
      <Photo key={index} src={src} alt={alt} close={close}/>
      <button className="album-close" aria-label="关闭大图" title="关闭大图 (Esc)" onClick={close}>×</button>
      <Steps index={index} count={count} select={next => {
        dialog.current.focus({preventScroll:true})
        select(next)
      }}/>
    </dialog>, document.body)
}

export function Gallery({host, images, load, layout}) {
  const ref = useRef(null)
  const [visible, setVisible] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    const release = layout(host, el)
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        observer.disconnect()
        setVisible(true)
      }
    }, {rootMargin:'280px'})
    // Wait for the first layout pass before testing the actual slot position.
    const ready = requestAnimationFrame(() => observer.observe(el))
    return () => { cancelAnimationFrame(ready); observer.disconnect(); release() }
  }, [host, layout])
  return <figure className="album" ref={ref} aria-label={images.length > 1 ? '组图预览' : '图片预览'}>
    {visible && <Preview {...{images, load}}/>}
  </figure>
}

function Preview({images, load}) {
  const [index, setIndex] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [sources, setSources] = useState({})
  const rail = useRef(null)
  const trigger = useRef(null)
  const count = images.length
  const src = sources[index] || undefined
  const alt = sources[index] === null ? '本地图片无法读取' : images[index].alt

  useEffect(() => {
    let stopped = false
    async function fill() {
      for (const [i, image] of images.entries()) {
        const data = await load(image.name)
        if (stopped) return
        setSources(old => ({...old, [i]: data}))
      }
    }
    fill()
    return () => { stopped = true }
  }, [images, load])

  // Give a user-selected photo priority while the strip is still loading.
  useEffect(() => {
    if (index === 0 || sources[index] !== undefined) return
    let stopped = false
    load(images[index].name).then(data => {
      if (!stopped) setSources(old => ({...old, [index]: data}))
    })
    return () => { stopped = true }
  }, [index, images, load])

  useLayoutEffect(() => {
    const row = rail.current
    if (!row) return
    const reveal = () => {
      const t = row.children[index]
      if (t.offsetLeft < row.scrollLeft || t.offsetLeft + t.offsetWidth > row.scrollLeft + row.clientWidth)
        row.scrollLeft = t.offsetLeft - (row.clientWidth - t.offsetWidth) / 2
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [index])

  function select(next) {
    if (next < 0 || next >= count) return
    if (!expanded) {
      rail.current?.children[next]?.focus({preventScroll:true})
    }
    setIndex(next)
  }
  function keys(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return
    e.preventDefault()
    const next = index + (e.key === 'ArrowRight' ? 1 : -1)
    select(next)
  }
  function open(e) {
    trigger.current = e.currentTarget
    setExpanded(true)
  }
  function close() {
    setExpanded(false)
    requestAnimationFrame(() => trigger.current?.focus({preventScroll:true}))
  }
  return <>
    <div className="album-content" onKeyDown={keys}>
      <div className="album-stage">
        <button className="album-zoom" aria-label="放大图片" onClick={open}>
          <img className="illustration" src={src} alt={alt}/>
        </button>
        <button className="album-expand" aria-label="查看大图" title="查看大图" onClick={open}>⤢</button>
        <Steps {...{index, count, select}}/>
      </div>
      {count > 1 && <div className="album-rail" ref={rail}>
        {images.map((_, i) => <button key={i} className="album-thumb" aria-pressed={i === index}
          aria-label={'第 ' + (i+1) + ' 张'} onClick={() => select(i)}>
          <img src={sources[i] || undefined} alt={sources[i] === null ? String(i+1) : ''}/>
        </button>)}
      </div>}
    </div>
    {expanded && <Lightbox {...{src, alt, index, count, select, close}} onKeyDown={keys}/>}
  </>
}
