export const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
export const isX = s => s.kind?.startsWith('X ·');
export const pageSize = 20;
export const platforms = {x:'X', wechat:'公众号', douyin:'抖音', zhihu:'知乎', bilibili:'B 站'}
const domains = {
  x:['x.com','twitter.com'], douyin:['douyin.com','iesdouyin.com'],
  zhihu:['zhihu.com'], bilibili:['bilibili.com','b23.tv']
}
export function platformOf(s) {
  if (isX(s)) return 'x'
  let host = s.site
  if (s.url) {
    try {host = new URL(s.url).hostname} catch {return ''}
  }
  host = host?.toLowerCase().replace(/\.$/,'') || ''
  if (host === 'mp.weixin.qq.com') return 'wechat'
  return Object.keys(domains).find(k => domains[k].some(d => host === d || host.endsWith('.'+d))) || ''
}
export const aiLabel = s => ({
  reviewed:'AI 已复核', needs_review:'AI 建议人工确认', pending:'AI 待复核'
})[s] || 'AI 未复核'

export function preference(key, fallback = '') {
  try { return localStorage.getItem('starfolio.' + key) || fallback }
  catch { return fallback }
}

function makeTimeFormatter(zone) {
  const options = {
    timeZone:zone || undefined, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
  }
  try {return new Intl.DateTimeFormat('en-GB', {...options,timeZoneName:'longOffset'})}
  catch {return new Intl.DateTimeFormat('en-GB', {...options,timeZoneName:'short'})}
}

export function dateDisplay(zone) {
  const formatter = makeTimeFormatter(zone)
  return function displayTime(raw) {
    const stamp = raw?.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/)
    if (!stamp) return raw
    const wall = new Date(stamp[1]+'Z'), date = new Date(stamp[1]+stamp[2])
    if (!Number.isFinite(+date) || !Number.isFinite(+wall) || wall.toISOString().slice(0,19) !== stamp[1]) return raw
    const p = Object.fromEntries(formatter.formatToParts(date).map(({type,value}) => [type,value]))
    const offset = /^(GMT|UTC)$/.test(p.timeZoneName) ? 'UTC+00:00' : p.timeZoneName.replace(/^GMT/,'UTC')
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ${offset}`
  }
}

export function initialZone() {
  const zone = preference('displayTimeZone');
  try { makeTimeFormatter(zone); return zone }
  catch { return '' }
}
