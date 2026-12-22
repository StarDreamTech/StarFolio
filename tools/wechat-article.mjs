// Only project the visible article and its byline. The Rust importer sanitizes
// markup and downloads static images through its normal, bounded image store.
const {url, run} = __STARFOLIO_OPTIONS__
const task = await createTaskSpace('StarFolio WeChat ' + run)
try {
  // The default page can belong to a browser extension.
  const page = await task.newPage()
  await page.goto(url, {timeout: 25000})
  await page.waitForFunction(() => {
    const body = document.querySelector('#js_content')
    return (body && (body.innerText.trim() || body.querySelector('img')) &&
      document.querySelector('#activity-name')?.innerText.trim() &&
      document.querySelector('#publish_time')?.innerText.trim()) ||
      document.querySelector('#js_verify, #js_captcha, .weui-msg, #js_article_removed')
  }, undefined, {timeout: 9000}).catch(() => {})
  const result = await page.evaluate(async () => {
    const body = document.querySelector('#js_content')
    if (location.origin !== 'https://mp.weixin.qq.com' || !body ||
        !body.getClientRects().length || getComputedStyle(body).visibility === 'hidden' ||
        document.querySelector('#js_pay_preview, #js_pay_area, #js_verify, #js_captcha')?.getClientRects().length) {
      return null
    }
    const header = document.createElement('header')
    for (const id of ['activity-name', 'js_name', 'js_author_name', 'publish_time', 'copyright_logo']) {
      const source = id === 'js_author_name'
        ? document.getElementById('js_author_name_text') || document.getElementById(id)
        : document.getElementById(id)
      if (!source || !source.innerText.trim()) continue
      const field = document.createElement('span')
      field.id = id
      field.textContent = source.innerText.trim()
      header.append(field)
    }
    const copy = body.cloneNode(true)
    copy.querySelectorAll('script,style,noscript,form,iframe,video,audio,source,button,svg,[hidden],[aria-hidden="true"],mp-style-type').forEach(e => e.remove())
    for (const el of copy.querySelectorAll('*')) {
      if (el.style?.display === 'none' || el.style?.visibility === 'hidden') {
        el.remove()
        continue
      }
      for (const attr of [...el.attributes]) {
        if (!['href','alt','src','data-src','data-original','width','height','class'].includes(attr.name))
          el.removeAttribute(attr.name)
      }
      if (el.localName === 'img' && el.dataset.src) el.removeAttribute('src')
    }
    const images = [...copy.querySelectorAll('img')]
    if (images.length > 1000) return null
    const data = new Map()
    let total = 0
    for (const img of images) {
      const raw = img.getAttribute('data-src') || img.getAttribute('data-original') ||
        img.getAttribute('src')
      if (!raw) continue
      const url = new URL(raw, location.href)
      if (url.protocol !== 'https:' || url.hostname !== 'mmbiz.qpic.cn' ||
          url.username || url.password || url.port ||
          !/^\/sz_mmbiz_[a-z0-9_]+\//i.test(url.pathname)) throw Error('Unexpected image source')
      url.hash = ''
      if (!data.has(url.href)) {
        const response = await fetch(url.href, {mode:'cors',credentials:'omit',redirect:'error'})
        const mime = response.headers.get('content-type')?.split(';',1)[0].toLowerCase()
        if (!response.ok || !['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(mime))
          throw Error('Image unavailable')
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!bytes.length || bytes.length > 12*1024*1024 || (total += bytes.length) > 200*1024*1024)
          throw Error('Image size limit')
        let binary = ''
        for (let start=0; start<bytes.length; start+=32768)
          binary += String.fromCharCode(...bytes.subarray(start,start+32768))
        data.set(url.href, 'data:'+mime+';base64,'+btoa(binary))
      }
      img.removeAttribute('data-src')
      img.removeAttribute('data-original')
      img.setAttribute('src', data.get(url.href))
    }
    return {url: location.href, html:header.outerHTML+'<div id="js_content">'+copy.innerHTML+'</div>'}
  })
  if (result && result.html.length <= 16 * 1024 * 1024)
    console.log('STARFOLIO_RESULT ' + JSON.stringify({url:result.url,html:result.html}))
} finally {
  if (task.spaceId !== 0 && task.ownership === 'agent') await task.finish({keep:[]})
}
