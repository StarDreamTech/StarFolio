// Extract a visible Douyin image-text note (/note/<id>) via EgoLite.
// The Rust importer sanitizes markup and stores images in the local image store.
const {url, run} = __STARFOLIO_OPTIONS__
const task = await createTaskSpace('StarFolio Douyin ' + run)
try {
  const page = await task.newPage()
  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 30000})
  await page.waitForFunction(() => {
    const path = location.pathname
    if (/^\/video\/\d+/.test(path)) return true
    if (!/^\/note\/\d+/.test(path)) return false
    const text = document.body?.innerText || ''
    const hasNoteImg = [...document.querySelectorAll('img')].some(i => {
      const s = i.currentSrc || i.src || ''
      return (s.includes('aweme_images') || s.includes('pcweb_cover')) && i.naturalWidth >= 200
    })
    return text.includes('发布时间') && hasNoteImg
  }, undefined, {timeout: 18000}).catch(() => {})
  await page.waitForTimeout(1000)
  const meta = await page.evaluate(() => {
    const path = location.pathname
    if (/^\/video\/\d+/.test(path)) {
      return {error: '该链接为抖音视频而非图文作品，请使用媒体收藏或导入。'}
    }
    const noteMatch = path.match(/^\/note\/(\d+)/)
    if (!noteMatch) return null
    const canonicalUrl = 'https://www.douyin.com/note/' + noteMatch[1]

    // 1. Collect ONLY the note's own slide images (biz_tag=aweme_images).
    // pcweb_cover is also used by sidebar "TA的作品 / 相关推荐" thumbnails, so never mix it in.
    const imgByKey = new Map()
    for (const img of document.querySelectorAll('img')) {
      const raw = img.currentSrc || img.src || ''
      if (!raw || !raw.startsWith('http')) continue
      let parsed
      try { parsed = new URL(raw) } catch { continue }
      if (!parsed.hostname.endsWith('.douyinpic.com') && !parsed.hostname.endsWith('.byteimg.com')) continue
      if (raw.includes('aweme-avatar') || raw.includes('tsj2vxp0zn') || raw.includes('twemoji') || raw.includes('aweme_comment')) continue
      if (!raw.includes('aweme_images')) continue
      const key = parsed.pathname.split('~')[0]
      const score = (img.naturalWidth >= 500 ? 2 : 0) + (img.getBoundingClientRect().width >= 200 ? 1 : 0)
      const prev = imgByKey.get(key)
      if (!prev || score > prev.score) {
        imgByKey.set(key, {url: parsed.href, score})
      }
    }

    // 2. Author name & profile link
    const authorAvatar = [...document.querySelectorAll('img[src*="aweme-avatar"]')].find(
      i => i.alt && i.alt.trim() && !i.alt.includes('头像') && i.getBoundingClientRect().width >= 36
    ) || [...document.querySelectorAll('img[src*="aweme-avatar"]')].find(
      i => i.alt && i.alt.trim() && i.getBoundingClientRect().width >= 36
    )
    const author = (authorAvatar?.alt || '').replace(/头像$/, '').trim()
    const profileLink = [...document.querySelectorAll('a[href*="/user/"]')].find(
      a => a.href && !a.href.includes('/user/self') && (!author || a.innerText.includes(author) || a.querySelector('img[src*="aweme-avatar"]'))
    )?.href || ''

    // 3. Extract full note text:
    // Priority A: pcweb_cover img alt (preserves exact paragraph breaks + hashtags)
    let text = ''
    for (const img of document.querySelectorAll('img')) {
      const raw = img.currentSrc || img.src || ''
      if (raw.includes('pcweb_cover') && img.alt && img.alt.trim().length > text.length) {
        text = img.alt.trim()
      }
    }
    // Priority B: slice body.innerText before "发布时间：" and after author/follow header
    if (!text) {
      const full = document.body?.innerText || ''
      const pubIdx = full.indexOf('发布时间')
      if (pubIdx > 0) {
        let slice = full.slice(0, pubIdx)
        const followIdx = Math.max(slice.lastIndexOf('\n已关注\n'), slice.lastIndexOf('\n关注\n'))
        if (followIdx >= 0) {
          slice = slice.slice(followIdx).replace(/^\s*(?:已关注|关注)\s*/, '')
        } else if (author) {
          const aIdx = slice.lastIndexOf(author)
          if (aIdx >= 0) slice = slice.slice(aIdx + author.length)
        }
        const lines = slice.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
        while (lines.length > 1 && (lines[0] === author || /^粉丝[\d.万]+/.test(lines[0]) || lines[0] === '已关注' || lines[0] === '关注')) {
          lines.shift()
        }
        text = lines.join('\n')
      }
    }

    // 4. Publish time
    const timeMatch = (document.body?.innerText || '').match(/发布时间[：:]\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/)
    const published = timeMatch ? timeMatch[1].trim() : ''

    // 5. Title
    let title = (document.title || '').replace(/\s*-\s*抖音\s*$/, '').trim()
    if (!title || title === '抖音' || title === '记录美好生活' || title === author) {
      const firstLine = (text || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || ''
      title = firstLine.length > 48 ? firstLine.slice(0, 48).trim() + '…' : firstLine
    }

    return {
      canonicalUrl,
      title,
      author,
      profileLink,
      published,
      text,
      imageUrls: [...imgByKey.values()].slice(0, 50).map(x => x.url),
    }
  })

  if (meta && meta.error) {
    console.log('STARFOLIO_RESULT ' + JSON.stringify({error: meta.error}))
  } else if (meta && (meta.text || meta.imageUrls?.length)) {
    // Download signed Douyin images from Node.js context (avoids browser CORS limits)
    const dataImages = []
    let total = 0
    for (const imgUrl of meta.imageUrls || []) {
      try {
        const res = await fetch(imgUrl, {
          headers: {
            'Referer': 'https://www.douyin.com/',
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
          }
        })
        const mime = res.headers.get('content-type')?.split(';', 1)[0].toLowerCase()
        if (!res.ok || !['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(mime)) continue
        const buf = Buffer.from(await res.arrayBuffer())
        if (!buf.length || buf.length > 12 * 1024 * 1024 || (total += buf.length) > 12 * 1024 * 1024) continue
        dataImages.push('data:' + mime + ';base64,' + buf.toString('base64'))
      } catch {}
    }

    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const header = [
      meta.title ? `<span id="dy_title">${esc(meta.title)}</span>` : '',
      meta.author ? `<span id="dy_author">${esc(meta.author)}</span>` : '',
      meta.profileLink ? `<a id="dy_profile" href="${esc(meta.profileLink)}">${esc(meta.author || '作者')}</a>` : '',
      meta.published ? `<span id="dy_published">${esc(meta.published)}</span>` : '',
    ].filter(Boolean).join('')

    const imgHtml = dataImages.map((src, idx) => `<p><img src="${src}" alt="图 ${idx + 1}"></p>`).join('')
    const textHtml = meta.text
      ? meta.text.split(/\r?\n+/).map(line => line.trim()).filter(Boolean).map(line => `<p>${esc(line)}</p>`).join('')
      : ''

    const html = `<header>${header}</header><div id="dy_content">${imgHtml}${textHtml}</div>`
    if (html.length <= 16 * 1024 * 1024) {
      console.log('STARFOLIO_RESULT ' + JSON.stringify({url: meta.canonicalUrl, html}))
    }
  }
} finally {
  if (task.spaceId !== 0 && task.ownership === 'agent') await task.finish({keep: []})
}
