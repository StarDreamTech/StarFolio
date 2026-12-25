// Render a general web article (including JS-rendered or proxied docs/cookbooks) via EgoLite.
// The Rust importer sanitizes markup and stores static images in the local image store.
const {url, run} = __STARFOLIO_OPTIONS__
const task = await createTaskSpace('StarFolio Web ' + run)
try {
  const page = await task.newPage()
  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 30000})
  await page.waitForFunction(() => {
    const main = document.querySelector('article, [itemprop="articleBody"], main, [role="main"]') || document.body
    return main && (main.innerText || '').trim().length > 120
  }, undefined, {timeout: 12000}).catch(() => {})
  await page.waitForTimeout(800)
  const result = await page.evaluate(async () => {
    const pickMain = () => {
      for (const sel of ['article', '[itemprop="articleBody"]', 'main', '[role="main"]', 'body']) {
        const els = [...document.querySelectorAll(sel)]
        if (!els.length) continue
        els.sort((a, b) => (b.innerText?.length || 0) - (a.innerText?.length || 0))
        if ((els[0].innerText?.trim().length || 0) > 60) return els[0]
      }
      return document.body
    }
    const main = pickMain()
    if (!main || !(main.innerText || '').trim()) return null

    const copy = main.cloneNode(true)
    copy.querySelectorAll('script,style,noscript,form,iframe,video,audio,source,button,svg,[hidden],[aria-hidden="true"],nav,footer').forEach(e => e.remove())
    const images = [...copy.querySelectorAll('img')]
    const data = new Map()
    let total = 0
    for (const img of images.slice(0, 200)) {
      const raw = img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src')
      if (!raw || raw.startsWith('data:image/')) continue
      let resolved
      try { resolved = new URL(raw, location.href) } catch { continue }
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue
      if (!data.has(resolved.href)) {
        try {
          const res = await fetch(resolved.href, {credentials: 'omit'})
          const mime = res.headers.get('content-type')?.split(';', 1)[0].toLowerCase()
          if (res.ok && ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(mime)) {
            const bytes = new Uint8Array(await res.arrayBuffer())
            if (bytes.length > 0 && bytes.length <= 12 * 1024 * 1024 && (total += bytes.length) <= 12 * 1024 * 1024) {
              let binary = ''
              for (let start = 0; start < bytes.length; start += 32768) {
                binary += String.fromCharCode(...bytes.subarray(start, start + 32768))
              }
              data.set(resolved.href, 'data:' + mime + ';base64,' + btoa(binary))
            }
          }
        } catch {}
      }
      if (data.has(resolved.href)) {
        img.removeAttribute('data-src')
        img.removeAttribute('data-original')
        img.removeAttribute('srcset')
        img.setAttribute('src', data.get(resolved.href))
      }
    }

    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const metaTags = []
    if (document.title) metaTags.push(`<title>${esc(document.title)}</title>`)
    for (const [attr, name] of [
      ['property', 'og:title'],
      ['name', 'author'],
      ['property', 'article:published_time'],
      ['name', 'publish_date'],
    ]) {
      const val = document.querySelector(`meta[${attr}="${name}"]`)?.getAttribute('content')?.trim()
      if (val) metaTags.push(`<meta ${attr}="${name}" content="${esc(val)}">`)
    }
    return {
      url: location.href,
      html: `<!doctype html><html><head>${metaTags.join('')}</head><body><article>${copy.innerHTML}</article></body></html>`
    }
  })
  if (result && result.html && result.html.length <= 16 * 1024 * 1024) {
    console.log('STARFOLIO_RESULT ' + JSON.stringify({url: result.url, html: result.html}))
  }
} finally {
  if (task.spaceId !== 0 && task.ownership === 'agent') await task.finish({keep: []})
}
