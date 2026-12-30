// Enhance the display copy only. The archived HTML and its hash stay intact.
function webAddress(raw) {
  if (!/^https?:\/\/[^/\s\\]/i.test(raw) || /[\s\\\u0000-\u001f]/.test(raw)) return false
  try {
    const url = new URL(raw)
    return !!url.hostname && !url.username && !url.password && !url.port
  } catch {return false}
}

// X exports store plain text in the first paragraph and link targets in
// separate paragraphs. Move a saved link only when its label matches in
// this post. A shortened display URL must keep its original destination.
function restorePostLinks(body) {
  const first = body.firstElementChild
  if (!first?.matches('p') || first.querySelector(':not(br)')) return
  const text = [...first.childNodes].map(n => n.nodeName === 'BR' ? '\n' : n.textContent).join('')
  const doc = body.ownerDocument
  const result = doc.createDocumentFragment()
  let pos = 0
  function appendText(value) {
    value.split('\n').forEach((line,i) => {
      if (i) result.append(doc.createElement('br'))
      if (line) result.append(line)
    })
  }
  for (const p of [...body.children]) {
    const link = p.firstElementChild
    if (p === first || !p.matches('p') || p.childNodes.length !== 1 ||
        !link?.matches('a[href]') || link.childElementCount || !webAddress(link.getAttribute('href'))) continue
    const label = link.textContent.trim()
    // X can insert line breaks into the displayed URL, including after "https://".
    const compact = label.replace(/\n/g,'')
    if (!webAddress(compact)) continue
    const match = label !== compact && text.includes(label,pos) ? label : compact
    const start = text.indexOf(match,pos)
    if (start < 0) continue
    // Do not match part of a longer URL or a different URL with the same prefix.
    if (/[\w@/]/.test(text.charAt(start-1)) || /[\w/?#&=%+-]/.test(text.charAt(start+match.length))) continue
    appendText(text.slice(pos,start))
    link.textContent = compact
    result.append(link)
    p.remove()
    pos = start+match.length
  }
  if (pos) {
    appendText(text.slice(pos))
    first.replaceChildren(result)
  }
}

function trimEnd(raw) {
  // Keep balanced parentheses in paths such as /wiki/Foo_(bar).
  const balance = {'(':0, '[':0, '{':0}
  const pairs = {')':'(', ']':'[', '}':'{'}
  for (const c of raw) {
    if (c in balance) balance[c]++
    if (c in pairs) balance[pairs[c]]--
  }
  let end = raw.length
  while (end) {
    const c = raw[end-1]
    if (c in pairs && balance[pairs[c]] < 0) balance[pairs[c]]++
    else if (!/[.,;:!?']/.test(c)) break
    end--
  }
  return raw.slice(0,end)
}

function linkText(node) {
  const text = node.data, doc = node.ownerDocument
  const fragment = doc.createDocumentFragment()
  let pos = 0
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"\\\x60，。！？；：、（）【】《》「」『』“”‘’]+/gi)) {
    const url = trimEnd(match[0])
    if (!webAddress(url) || url.includes('…') || match[0].endsWith('...')) continue
    const link = doc.createElement('a')
    link.setAttribute('href',url)
    link.rel = 'noreferrer noopener'
    link.textContent = url
    fragment.append(text.slice(pos,match.index),link)
    pos = match.index+url.length
  }
  if (pos) {
    fragment.append(text.slice(pos))
    node.replaceWith(fragment)
  }
}

export function linkifyReader(root, sourceUrl) {
  const isX = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i.test(sourceUrl)
  for (const body of root.querySelectorAll('.post .body')) {
    if (isX) restorePostLinks(body)
    const walker = root.ownerDocument.createTreeWalker(body,NodeFilter.SHOW_TEXT)
    const nodes = []
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (/https?:\/\//i.test(node.data) && !node.parentElement.closest('a,pre,code,kbd,script,style,textarea')) {
        nodes.push(node)
      }
    }
    for (const node of nodes) linkText(node)
  }
}
