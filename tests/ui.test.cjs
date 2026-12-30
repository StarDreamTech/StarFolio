// Exercise the bundled React app. IPC and missing layout APIs are the only
// stand-ins. WKWebView sandbox interactions also require the macOS smoke test.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { JSDOM } = require('jsdom')
const markup = fs.readFileSync('dist/index.html','utf8')
const bundle = fs.readFileSync('dist/app.js','utf8')
const saved = '2025-02-04T02:33:44.123456+00:00'
const row = (id, extra = {}) => ({
  id:String(id), title:'Article ' + id, saved, posts:3, images:2, site:'example.org', ...extra
})

async function boot(t, {rows = [row(1)], info = {}, storage = {}, language = 'en-US', handlers = {}} = {}) {
  const dom = new JSDOM(markup, {url:'https://localhost/', runScripts:'outside-only', pretendToBeVisual:true})
  const w = dom.window, d = w.document, calls = [], errors = []
  const $ = id => d.getElementById(id)
  const all = selector => [...d.querySelectorAll(selector)]
  const last = cmd => calls.filter(c => c.cmd === cmd).at(-1)?.args
  const tick = async () => {
    for (let i = 0; i < 4; i++) await new Promise(resolve => setTimeout(resolve, 2))
    if (errors.length) throw errors[0]
  }
  t.after(() => {w.close(); assert.deepEqual(errors, [])})
  w.addEventListener('error', event => errors.push(event.error))
  Object.defineProperty(w.navigator,'language',{value:language})
  Object.assign(w.localStorage, storage)
  w.matchMedia = () => ({matches:false})
  w.scrollTo = (x,y) => { w.scrollY = y }
  w.HTMLDialogElement.prototype.showModal = function(){ this.open = true }
  w.HTMLDialogElement.prototype.close = function(){ this.open = false }
  w.ResizeObserver = class { observe(){} unobserve(){} disconnect(){} }
  w.IntersectionObserver = class {
    constructor(f) {this.f = f}
    observe(target) {this.f([{target, isIntersecting:true}])}
    unobserve(){}
    disconnect(){}
  }
  w.__TAURI__ = {core:{invoke:async (cmd,args) => {
    calls.push({cmd,args})
    if (handlers[cmd]) return handlers[cmd](args)
    switch (cmd) {
      case 'app_info': return {version:'1.0.0', update_supported:true, ...info}
      case 'lock_status': return false
      case 'catalog': return ['/synthetic',rows.slice()]
      case 'folders': return {names:{}, articles:{}}
      case 'archive_queue': return []
      case 'read': return {html:'', css:'', site_css:''}
      case 'copy_article': return [2,1]
      case 'thumbnail': return 'data:image/jpeg;base64,' + w.btoa(args.id)
      case 'image': return 'data:image/png;base64,' + w.btoa(args.name)
      case 'open_link': return
      default: throw Error('Unexpected IPC ' + cmd)
    }
  }}}
  w.eval(bundle)
  await tick()
  async function click(target) {
    if (typeof target === 'string') target = $(target)
    assert.ok(target)
    target.click()
    await tick()
  }
  async function set(id, value) {
    const input = $(id)
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value').set
    setter.call(input,value)
    input.dispatchEvent(new w.Event(input.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}))
    await tick()
  }
  async function frame() {
    // jsdom does not navigate srcdoc by itself.
    const iframe = $('frame')
    assert.equal(iframe.getAttribute('sandbox'), 'allow-same-origin')
    const doc = iframe.contentDocument
    doc.open()
    doc.write(iframe.srcdoc)
    doc.close()
    iframe.dispatchEvent(new w.Event('load'))
    await tick()
    await new Promise(resolve => w.requestAnimationFrame(resolve))
    await tick()
    return doc
  }
  return {w, d, $, all, calls, last, tick, click, set, frame, cards:() => all('#items .card')}
}

test('ten photos, independent groups, boundary clicks, keyboard, expand, original size and dismiss', async t => {
  const photo = n => '<img class="illustration" data-local="img'+n+'" alt="Photo '+n+'">'
  const html = '<article class="post"><div class="body">' +
    Array.from({length:10}, (_,i) => photo(i)).join(' \n') + '<p>Caption</p>' +
    photo(10) + '<a href="https://example.org">' + photo(11) + '</a></div></article>'
  const {w,d,click,cards,frame,tick,calls} = await boot(t, {handlers:{read:() => ({html})}})
  await click(cards()[0])
  const doc = await frame()
  const [first,second] = d.querySelectorAll('.album')
  const thumbs = [...first.querySelectorAll('.album-thumb')]
  assert.equal(thumbs.length,10)
  assert.equal(second.querySelector('.album-step'),null)
  assert.ok(doc.querySelector('a img'))
  const check = (i, root = first) => {
    assert.equal(root.querySelector('.album-index').textContent, (i+1)+' / 10')
    assert.equal(root.querySelector('.prev').disabled, i === 0)
    assert.equal(root.querySelector('.next').disabled, i === 9)
    assert.equal(root.querySelector('img').src, thumbs[i].firstChild.src)
    assert.equal(thumbs[i].getAttribute('aria-pressed'),'true')
  }
  check(0)
  await click(first.querySelector('.prev'))
  check(0)
  await click(first.querySelector('.next'))
  check(1)
  await click(thumbs[9])
  check(9)
  assert.equal(d.activeElement,thumbs[9])
  thumbs[9].dispatchEvent(new w.KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}))
  await tick()
  check(9)
  await click(first.querySelector('.album-expand'))
  const modal = d.querySelector('.album-overlay')
  assert.ok(modal.open)
  check(9,modal)
  await click(modal.querySelector('.prev'))
  check(8,modal)
  await click(modal.querySelector('.album-original'))
  assert.ok(modal.querySelector('.actual'))
  modal.dispatchEvent(new w.KeyboardEvent('keydown', {key:'ArrowLeft',bubbles:true}))
  await tick()
  check(7,modal)
  assert.equal(modal.querySelector('.actual'),null)
  await click(modal.querySelector('.album-close'))
  check(7)
  assert.equal(d.querySelector('.album-overlay'),null)
  await click(second.querySelector('.album-zoom'))
  assert.equal(d.querySelector('.album-original').alt,'Photo 10')
  d.querySelector('.album-overlay').dispatchEvent(new w.Event('cancel',{cancelable:true}))
  await tick()
  assert.equal(d.querySelector('.album-overlay'),null)
  assert.equal(calls.filter(c => c.cmd === 'image').length,12)
  await click('back')
  assert.equal(d.querySelector('iframe'),null)
})

test('shelf and article navigation respect the full filtered list, pages, scroll position and bounds', async t => {
  const author = {key:'one', label:'Shared (@one)'}
  const rows = Array.from({length:43},(_,i) => row(i+1,{author, title:i===42 ? 'Unique' : 'Extra '+i}))
  const {w, $, d, last, click, set, cards} = await boot(t, {rows})
  assert.equal(cards().length,20)
  assert.equal($('author').options[1].text,'Shared (@one) · 43 篇')
  assert.equal($('prevPage').disabled,true)
  await click('prevPage')
  assert.equal($('pageNumber').textContent,'第 1 / 3 页')
  await click('nextPage')
  assert.equal(d.activeElement, $('shelfTitle'))
  assert.equal($('count').textContent,'显示第 21–40 篇 · 匹配 43 篇 / 全部 43 篇')
  await click('nextPage')
  assert.equal(cards().length,3)
  assert.equal($('nextPage').disabled,true)
  await click('nextPage')
  assert.equal($('pageNumber').textContent,'第 3 / 3 页')
  w.scrollY = 320
  await click(cards()[2])
  assert.equal($('nextRead').disabled,true)
  await click('nextRead')
  assert.equal(last('read').id,'43')
  w.scrollY = 0
  await click('back')
  assert.equal(w.scrollY,320)
  await click('prevPage')
  assert.equal(w.scrollY,0)
  await click('nextPage')
  await click(cards()[0])
  await click('prevRead')
  assert.equal(last('read').id,'40')
  assert.equal($('pageNumber').textContent,'第 2 / 3 页')
  await click('nextRead')
  await click('back')
  assert.equal($('pageNumber').textContent,'第 3 / 3 页')
  await click('prevPage')
  await set('author','one')
  assert.equal($('pageNumber').textContent,'第 1 / 3 页')
  await click(cards()[0])
  assert.equal($('prevRead').disabled,true)
  await click('back')
  await click('nextPage')
  await set('find','Extra')
  assert.equal($('pageNumber').textContent,'第 1 / 3 页')
  assert.equal($('author').options[1].text,'Shared (@one) · 42 篇')
  await set('find','Unique')
  assert.equal($('pager').hidden,true)
  await click(cards()[0])
  assert.equal($('prevRead').disabled,true)
  assert.equal($('nextRead').disabled,true)
  assert.equal(d.querySelector('.article-nav span').textContent,'1 / 1 篇')
})

test('filters, author counts, unknown authors, OCR, X and published dates',async t => {
  const rows = [
    ['X','x.com','社交帖子',['科学'],'one','Shared (@one)'],
    ['Paper','else.example','随笔',['科学','艺术'],'paper','Shared'],
    ['Older','x.com','随笔',[],'one','Shared (@one)'],
    ['Second','x.com','社交帖子',['艺术'],'two','Shared (@two)'],
    ['No byline','x.com','随笔',[],null]
  ].map(([title,site,category,tags,key,label],id) => row(id,{
    title, site, category, tags, author:key ? {key,label} : null,
    kind:site === 'x.com' ? 'X · 讨论' : '文章'
  }))
  const {$, click, set, cards, w, tick} = await boot(t, {rows})
  const options = () => [...$('author').options].map(o => o.text)
  const titles = () => cards().map(b => b.firstChild.textContent)
  await click('filterBtn')
  await set('site','x.com')
  assert.equal(cards().length,4)
  assert.deepEqual(options(),['全部作者','Shared (@one) · 2 篇','Shared (@two) · 1 篇','未记录作者 · 1 篇'])
  await set('author','two')
  assert.deepEqual(titles(),['Second'])
  await set('tag','科学')
  assert.deepEqual(titles(),[])
  assert.deepEqual(options(),['全部作者','Shared (@one) · 1 篇','Shared (@two) · 0 篇'])
  await set('author','one')
  await set('category','随笔')
  assert.equal(cards().length,0)
  await set('tag','__untagged')
  assert.deepEqual(titles(),['Older'])
  await set('author','__unknown_author')
  assert.deepEqual(titles(),['No byline'])
  await click('clearFilters')
  assert.equal(cards().length,5)
  await set('find','@one')
  assert.equal(cards().length,2)
  await set('author','one')
  await set('site','else.example')
  assert.equal($('author').value,'')
  assert.equal(cards().length,0)
  await set('find','')
  assert.deepEqual(options(),['全部作者','Shared · 1 篇'])
  await click('xBtn')
  assert.match($('xStats').textContent,/4 篇主帖 · 8 条回复 · 8 张图片/)
  await click($('authors').firstChild)
  assert.equal(cards().length,2)
  await click('articleBtn')
  assert.deepEqual(titles(),['Paper'])
  rows.splice(0,rows.length,...[null,'2023-01-01','2026-01-01'].map((published,id) =>
    row(id,{published,image_text:id === 1 ? '识别到的独特句子' : ''})))
  w.dispatchEvent(new w.Event('focus'))
  await tick()
  await click('allBtn')
  await set('find','独特句子')
  assert.deepEqual(titles(),['Article 1'])
  await set('find','')
  await set('sort','published')
  assert.deepEqual(titles(),['Article 2','Article 1','Article 0'])
  await set('sort','oldest')
  assert.deepEqual(titles(),['Article 1','Article 2','Article 0'])
})

test('reading language, fallback, original toolbar, copy with replies and error recovery',async t => {
  const rows = [row('one',{title:'Original English', chinese_title:'中文标题'}),row('two'),row('image',{posts:1})]
  const sources = {one:'https://example.org/post', two:'https://example.net/thread'}
  let fail = false
  const app = await boot(t,{rows,handlers:{
    read:args => ({html:'',translated:args.id === 'one' && args.preferChinese,source_url:sources[args.id]}),
    open_link(){if (fail) throw Error('failed')},
    copy_article(){if (fail) throw Error('failed'); return [2,1]}
  }})
  const {w, $, click, set, cards, last} = app
  assert.equal(cards()[0].firstChild.textContent,'Original English')
  assert.equal($('copyArticle'),null)
  await click(cards()[0])
  assert.equal(last('read').preferChinese,false)
  assert.equal(last('open_link'),undefined)
  await click('openOriginal')
  assert.equal(last('open_link').url,sources.one)
  await click('readerSettings')
  await click('languageBtn')
  assert.equal($('readingLanguage').value,'system')
  await set('readingLanguage','zh-Hans')
  await click('saveLanguage')
  await click($('aboutPanel').querySelector('.close'))
  assert.equal(last('read').preferChinese,true)
  await click('copyArticle')
  assert.equal(last('copy_article').id,'one')
  assert.equal(last('copy_article').replies,false)
  assert.equal(last('copy_article').preferChinese,true)
  assert.match($('status').textContent,/2 张图片.*1 处缺图/)
  await click('copyReplies')
  await click('copyArticle')
  assert.equal(last('copy_article').replies,true)
  await click('nextRead')
  await click('copyArticle')
  assert.equal(last('copy_article').preferChinese,false)
  assert.equal(last('copy_article').replies,false)
  fail = true
  await click('copyArticle')
  assert.match($('status').textContent,/复制失败/)
  assert.equal($('copyArticle').disabled,false)
  assert.equal($('back').disabled,false)
  await click('openOriginal')
  assert.equal(last('open_link').url,sources.two)
  assert.match($('status').textContent,/无法打开原文/)
  await click('nextRead')
  assert.equal($('openOriginal'),null)
  assert.equal($('copyReplies').disabled,true)
  await click('back')
  await set('find','Original English')
  assert.equal(cards()[0].firstChild.textContent,'中文标题')
  const b = await boot(t,{rows,storage:{...w.localStorage}})
  assert.equal(b.cards()[0].firstChild.textContent,'中文标题')
  await b.click('aboutBtn')
  await b.click('languageBtn')
  await b.set('readingLanguage','original')
  await b.click('saveLanguage')
  await b.set('find','中文标题')
  assert.equal(b.cards()[0].firstChild.textContent,'Original English')
  const c = await boot(t,{rows,language:'zh-CN'})
  assert.equal(c.cards()[0].firstChild.textContent,'中文标题')
})

test('timezone applies to cards and reader, including DST, persistence and invalid values',async t => {
  const dates = [saved,'2025-02-04T02:22:11.123Z','2025-07-04T09:10:12+02:00','2025-02-04T02:22:11','2025-02-30T02:22:11Z','2025-02-04']
  const html = dates.map(date => '<time data-archive-time datetime="'+date+'">'+date+'</time>').join('')
  const a = await boot(t,{handlers:{read:() => ({html})}})
  await a.click('aboutBtn')
  await a.click('zoneBtn')
  assert.equal(a.$('timeZone').value,'')
  await a.set('timeZone','Asia/Shanghai')
  await a.click('saveZone')
  assert.match(a.cards()[0].title,/归档于 2025-02-04 10:33:44 UTC\+08:00/)
  await a.click(a.$('aboutPanel').querySelector('.close'))
  await a.click(a.cards()[0])
  const doc = await a.frame()
  const times = doc.querySelectorAll('time')
  assert.equal(times[1].textContent,'2025-02-04 10:22:11 UTC+08:00')
  assert.equal(times[1].dateTime,dates[1])
  assert.equal(times[1].title,'原始时间：'+dates[1])
  for (const i of [3,4,5]) assert.equal(times[i].textContent,dates[i])
  await a.click('readerSettings')
  await a.click('zoneBtn')
  assert.equal(a.$('timeZone').value,'Asia/Shanghai')
  await a.set('timeZone','America/New_York')
  await a.click('saveZone')
  assert.equal(times[0].textContent,'2025-02-03 21:33:44 UTC-05:00')
  assert.equal(times[2].textContent,'2025-07-04 03:10:12 UTC-04:00')
  const b = await boot(t,{storage:{...a.w.localStorage}})
  assert.match(b.cards()[0].title,/2025-02-03 21:33:44 UTC-05:00/)
  await b.click('aboutBtn')
  await b.click('zoneBtn')
  assert.equal(b.$('timeZone').value,'America/New_York')
  await b.set('timeZone','UTC')
  await b.click('saveZone')
  assert.match(b.cards()[0].title,/2025-02-04 02:33:44 UTC\+00:00/)
  const c = await boot(t,{storage:{'starfolio.displayTimeZone':'bad/zone'}})
  await c.click('aboutBtn')
  await c.click('zoneBtn')
  assert.equal(c.$('timeZone').value,'')
})

test('queue stays local, retries blocked jobs and keeps invalid input',async t => {
  const url = 'https://x.com/example/status/123'
  const pending = {id:'job', url, state:'pending'}
  let jobs = [], fail = false
  const {$, click, set, calls} = await boot(t,{handlers:{
    archive_queue:() => jobs,
    enqueue_url(args) {
      if (fail) throw Error('无效')
      assert.equal(args.url,url)
      jobs = [pending]
      return pending
    },
    retry_archive(args) {assert.equal(args.id,'job'); jobs = [pending]}
  }})
  await click('addBtn')
  await set('url',url)
  await click('save')
  assert.ok($('queuePanel'))
  assert.match($('status').textContent,/等待 Agent/)
  assert.match($('queueItems').textContent,/待处理/)
  jobs = [{...pending,state:'blocked',reason:'需要正常登录'}]
  await click('refreshQueue')
  assert.match($('queueItems').textContent,/需要正常登录/)
  await click($('queueItems').querySelector('button'))
  assert.match($('queueItems').textContent,/待处理/)
  fail = true
  await click('addBtn')
  await set('url',url)
  await click('save')
  assert.equal($('url').value,url)
  assert.match($('captureError').textContent,/无效/)
  assert.ok(!calls.some(x => ['save','import_file','read','open_link'].includes(x.cmd)))
})

test('updates require opt-in and explicit install, handle failure and allow retry', async t => {
  const key = 'starfolio.autoUpdate'
  let fail
  const a = await boot(t,{rows:[],handlers:{
    check_update:() => '1.1.0',
    install_update:() => new Promise((resolve,reject) => {fail = reject})
  }})
  assert.deepEqual(a.calls.map(c => c.cmd).sort(),['app_info','archive_queue','catalog','folders','lock_status'])
  await a.click('aboutBtn')
  assert.equal(a.$('appVersion').textContent,'版本 1.0.0')
  await a.click('githubBtn')
  assert.equal(a.last('open_link').url,'https://github.com/StarDreamTech/StarFolio')
  await a.click('checkUpdate')
  assert.match(a.$('updateState').textContent,/1\.1\.0/)
  assert.equal(a.last('install_update'),undefined)
  await a.click('installUpdate')
  assert.equal(a.$('checkUpdate').disabled,true)
  assert.equal(a.last('install_update').version,'1.1.0')
  fail(Error('模拟签名不匹配'))
  await a.tick()
  assert.match(a.$('updateState').textContent,/签名不匹配/)
  assert.equal(a.$('installUpdate'),null)
  await a.click('autoUpdate')
  assert.equal(a.w.localStorage.getItem(key),'on')
  const start = (info, check_update) => boot(t,{storage:{...a.w.localStorage}, info, handlers:{check_update}})
  const b = await start({},() => '1.1.0')
  assert.ok(b.$('aboutPanel').open && b.$('installUpdate'))
  await b.click('autoUpdate')
  assert.equal(b.w.localStorage.getItem(key),'off')
  const brew = await start({homebrew:true},() => '1.1.0')
  assert.equal(brew.$('aboutPanel'),null)
  assert.equal(brew.$('versionHint').textContent,'有新版本')
  await brew.click('aboutBtn')
  assert.match(brew.$('appVersion').textContent,/Homebrew/)
  assert.match(brew.$('updateState').textContent,/Homebrew/)
  assert.ok(brew.$('installUpdate'))
  const latest = await start({homebrew:true},() => null)
  assert.equal(latest.$('versionHint').textContent,'v1.0.0')
  await latest.click('aboutBtn')
  assert.match(latest.$('updateState').textContent,/已是最新/)
  const offline = await start({},() => {throw Error('模拟断网')})
  assert.equal(offline.$('aboutPanel'),null)
  await offline.click('aboutBtn')
  assert.match(offline.$('updateState').textContent,/模拟断网/)
  const unsupported = await start({update_supported:false},() => '1.1.0')
  assert.ok(!unsupported.calls.some(c => c.cmd === 'check_update'))
  await unsupported.click('aboutBtn')
  assert.equal(unsupported.$('checkUpdate'),null)
})

test('unified profile queue blocks updates while active, then opens archived posts',async t => {
  let finish, jobs=[]
  const a = await boot(t,{info:{homebrew:true,ego:true,desktop:true},handlers:{
    archive_queue:()=>jobs.slice(),
    enqueue_url:({url,limit})=>{
      assert.equal(url,'https://x.com/one')
      jobs=[{id:'one',url,profile:{handle:'one',limit},state:'profile_queued'}]
      return jobs[0]
    },
    run_profile_job:({id})=>new Promise(resolve => {
      assert.equal(id,'one')
      finish = () => {
        jobs=[{...jobs[0],state:'done',report:'新增 1 篇'}]
        resolve(jobs[0])
      }
    }),
    check_update:() => '1.1.0',
    import_directory:() => '@one · 已导入'
  }})
  await a.click('addBtn')
  assert.ok(!a.$('newX'))
  await a.set('url','https://x.com/one')
  await a.set('batchSize','10')
  await a.click('save')
  assert.equal(a.last('enqueue_url').limit,10)
  assert.equal(a.last('run_profile_job').id,'one')
  assert.match(a.$('queueItems').textContent,/正在备份/)
  await a.click('refreshQueue')
  assert.equal(a.calls.filter(c=>c.cmd==='run_profile_job').length,1)
  await a.click('aboutBtn')
  await a.click('checkUpdate')
  await a.click('installUpdate')
  assert.match(a.$('updateState').textContent,/等待博主备份/)
  assert.equal(a.last('install_update'),undefined)
  finish()
  await a.tick()
  await a.click(a.$('aboutPanel').querySelector('.close'))
  assert.match(a.$('queueItems').textContent,/新增 1 篇/)
  await a.click(a.all('.job-actions button')[0])
  assert.equal(a.$('find').value,'@one')
  assert.ok(!a.calls.some(c=>c.cmd==='read'))
  await a.click('importBtn')
  await a.click('pickFolder')
  assert.match(a.$('status').textContent,/已导入/)
  assert.equal(a.$('xBtn').getAttribute('aria-pressed'),'true')
})

test('one-click profiles run in order, retry on request and leave Agent work alone',async t=>{
  let jobs=[{id:'article',url:'https://example.org/post',state:'pending'}]
  const runs=[],finish=[]
  const a=await boot(t,{info:{desktop:true,ego:true},handlers:{
    archive_queue:()=>jobs.slice(),
    enqueue_clipboard:({limit})=>{
      const handle=jobs.length===1?'one':'two'
      const job={id:handle,url:'https://x.com/'+handle,state:'profile_queued',profile:{handle,limit}}
      jobs.push(job)
      return job
    },
    run_profile_job:({id})=>new Promise(resolve=>{
      runs.push(id)
      finish.push((state,reason)=>{
        jobs=jobs.map(j=>j.id===id?{...j,state,reason}:j)
        resolve(jobs.find(j=>j.id===id))
      })
    }),
    retry_archive:({id,limit})=>{
      jobs=jobs.map(j=>j.id===id?{...j,state:'profile_queued',profile:{...j.profile,limit},reason:null}:j)
    }
  }})
  await a.click('pasteQueue')
  assert.equal(a.last('enqueue_clipboard').limit,40)
  await a.click('pasteQueue')
  assert.deepEqual(runs,['one'])
  assert.match(a.$('queueItems').textContent,/等待备份/)
  finish.shift()('done')
  await a.tick()
  assert.deepEqual(runs,['one','two'])
  finish.shift()('blocked','无法读取主页')
  await a.tick()
  assert.match(a.$('queueItems').textContent,/无法读取主页/)
  await a.set('queueLimit','5')
  await a.click(a.all('.job-actions button').find(b=>b.textContent==='重新排队'))
  assert.deepEqual(runs,['one','two','two'])
  assert.equal(a.last('retry_archive').limit,5)
  finish.shift()('done')
  await a.tick()
  assert.equal(jobs[0].state,'pending')
  assert.equal(a.all('#queueItems li').length,3)
})

test('folder assignment, reader, removal and persistent organization independent of category',async t => {
  let state={names:{},articles:{}}
  const rows = [row(1,{category:'随笔',missing_images:1,missing_hint:'回复缺 1 张图'}), row(2,{kind:'X · 帖子'})]
  const handlers = {
    folders:()=>structuredClone(state),
    edit_folders:({change:c})=>{
      if (c.type==='create') {
        if(Object.values(state.names).includes(c.name))throw Error('已有同名文件夹')
        state.names.a=c.name
        if(c.article)state.articles[c.article]='a'
      } else if(c.type==='remove')state={names:{},articles:{}}
      else if(c.type==='rename')state.names[c.id]=c.name
      else if(c.id)state.articles[c.article]=c.id
      else delete state.articles[c.article]
      return structuredClone(state)
    }
  }
  const {click,set,all,$,cards,last} = await boot(t,{rows,handlers})
  assert.equal(all('.stats em')[0].textContent,'回复缺 1 张图')
  await click(all('.file-action')[0])
  assert.equal($('reader'),null)
  await click('newFolder')
  await set('folderName','  稍后读  ')
  await click('saveFolder')
  assert.equal(last('edit_folders').change.article,'1')
  assert.equal(state.names.a,'稍后读')
  assert.equal(all('.folder-label').length,1)
  await click(all('#folderNav > button')[1])
  assert.equal(cards().length,1)
  await click(cards()[0])
  assert.equal($('readerFolder').textContent,'稍后读')
  await click('readerFolder')
  await set('destination','')
  await click('saveFolder')
  assert.equal($('nextRead').disabled,true)
  assert.equal($('prevRead').disabled,true)
  await click('back')
  assert.equal(cards().length,0)
  await click(all('#folderNav > button')[0])
  assert.equal(cards().length,2)
  await click(all('.file-action')[1])
  await set('destination','a')
  await click('saveFolder')
  assert.equal(cards().length,1)
  const b=await boot(t,{rows,handlers})
  await b.click('xBtn')
  await b.click('filterBtn')
  await b.set('folderFilter','__unfiled')
  assert.equal(b.cards().length,0)
  await b.set('folderFilter','a')
  assert.equal(b.cards().length,1)
  await b.set('find','zzz')
  assert.equal(b.cards().length,0)
  await b.click('clearFilters')
  assert.equal(b.$('folderFilter').value,'')
  await b.click(b.all('[aria-label="新建文件夹"]')[0])
  await b.set('folderName','稍后读')
  await b.click('saveFolder')
  assert.match(b.all('[role="alert"]')[0].textContent,/同名/)
  await b.click(b.all('#folderPanel .close')[0])
  await b.click(b.all('#folderNav > button')[1])
  assert.equal(b.$('xBtn').getAttribute('aria-pressed'),'true')
  await b.click('xBtn')
  assert.equal(b.$('folderFilter').value,'a')
  await b.click(b.all('[aria-label="管理文件夹"]')[0])
  await b.click(b.all('.folder-line button')[0])
  await b.set('folderName','新名称')
  await b.click('saveFolder')
  assert.equal(b.$('shelfTitle').textContent,'新名称')
  await b.click(b.all('[aria-label="管理文件夹"]')[0])
  await b.click(b.all('.folder-line .danger')[0])
  await b.click('saveFolder')
  assert.equal(b.cards().length,2)
  assert.equal(b.$('folderFilter').value,'')
  assert.equal(b.$('category').options[1].textContent,'随笔')
  assert.equal(b.all('.folder-label').length,0)
})

test('unfiled pagination clamps when last item on final page moves',async t=>{
  const rows=Array.from({length:21},(_,i)=>row(i+1))
  const handlers={folders:()=>({names:{a:'笔记'},articles:{}}),
    edit_folders:()=>({names:{a:'笔记'},articles:{21:'a'}})}
  const {click,set,cards,$,all}=await boot(t,{rows,handlers})
  await click(all('#folderNav > button')[0])
  await click('nextPage')
  assert.equal(cards().length,1)
  await click(all('.file-action')[0])
  await set('destination','a')
  await click('saveFolder')
  assert.equal(cards().length,20)
  assert.ok($('pager').hidden && $('prevPage').disabled && $('nextPage').disabled)
})

test('media icons, folders, original order, local covers and likes',async t => {
  const rows=[
    row(1,{url:'https://www.douyin.com/note/1',media:{position:2,likes:100,cover:'1.webp'}}),
    row(2,{url:'https://v.douyin.com/2',media:{position:1,likes:0,cover:'2.jpg'}}),
    row(3,{url:'https://notdouyin.com/video/3'}),
    row(4,{url:'https://b23.tv/4'}),row(5,{url:'https://www.bilibili.com/video/5'}),
    row(6,{url:'https://zhuanlan.zhihu.com/p/6'}),row(7,{url:'https://twitter.com/user/status/7'}),
    row(8,{url:'https://mp.weixin.qq.com/s/example'})
  ]
  const {click,set,all,$,cards,last}=await boot(t,{rows,handlers:{
    folders:()=>({names:{f:'主题'},articles:{1:'f',4:'f'}})
  }})
  await click('douyinBtn')
  assert.equal($('douyinCount').textContent,2+'')
  assert.equal(all('.cover img').length,2)
  assert.equal(last('image').name,'1.webp')
  assert.equal(cards()[0].firstChild.textContent,'Article 2')
  await set('sort','likes')
  assert.equal(cards()[0].firstChild.textContent,'Article 1')
  await click(all('#folderNav > button')[1])
  assert.equal(cards().length,1)
  await click('bilibiliBtn')
  assert.equal(cards().length,1)
  await click(all('#folderNav > button')[1])
  assert.equal(cards().length,2)
  await click('zhihuBtn')
  assert.equal(cards()[0].firstChild.textContent,'Article 6')
  await click('xBtn')
  assert.equal(cards()[0].firstChild.textContent,'Article 7')
  await click('xBtn')
  assert.equal(cards().length,8)
  await click('wechatBtn')
  assert.equal($('wechatCount').textContent,'1')
  assert.equal(cards()[0].firstChild.textContent,'Article 8')
  await click('wechatBtn')
  assert.equal(cards().length,8)
})

test('WeChat articles filter by host and run through the desktop browser queue',async t=>{
  let finish,jobs=[]
  const url='https://mp.weixin.qq.com/s/example'
  const a=await boot(t,{info:{homebrew:true,ego:true,desktop:true},handlers:{
    archive_queue:()=>jobs.slice(),
    enqueue_url:({url:input})=>{
      assert.equal(input,url)
      jobs=[{id:'wechat-1',url,state:'wechat_queued'}]
      return jobs[0]
    },
    run_wechat_job:({id})=>new Promise(resolve=>{
      assert.equal(id,'wechat-1')
      finish=()=>{jobs=[{...jobs[0],state:'done',snapshot_id:'snap-1'}];resolve(jobs[0])}
    }),
    check_update:()=>'1.1.0',
    install_update:()=>{}
  }})
  await a.click('addBtn')
  await a.set('url',url)
  assert.match(a.$('newPanel').textContent,/这篇公众号文章的正文和配图/)
  assert.equal(a.$('batchSize'),null)
  await a.click('save')
  assert.equal(a.last('run_wechat_job').id,'wechat-1')
  assert.match(a.$('queueItems').textContent,/公众号 ·/)
  assert.match(a.$('queueItems').textContent,/正在备份/)
  await a.click('aboutBtn')
  await a.click('checkUpdate')
  await a.click('installUpdate')
  assert.match(a.$('updateState').textContent,/等待公众号文章备份/)
  finish()
  await a.tick()
  assert.match(a.$('queueItems').textContent,/已归档/)
  await a.click(a.all('.job-actions button')[0])
  assert.equal(a.last('read').id,'snap-1')
})

test('direct bookmark saves to local shelf without queueing a network capture',async t => {
  const rows=[]
  const a=await boot(t,{rows,handlers:{save_link:args=>{
    const s=row(1,args)
    rows.push(s)
    return s
  }}})
  await a.click('addBtn')
  await a.set('url','https://www.zhihu.com/question/12')
  await a.set('linkTitle','笔记')
  await a.click('saveLink')
  assert.equal(a.last('save_link').title,'笔记')
  assert.equal(a.last('enqueue_url'),undefined)
  assert.equal(a.$('zhihuBtn').getAttribute('aria-pressed'),'true')
  assert.equal(a.cards()[0].firstChild.textContent,'笔记')
})

test('one click enqueues a clipboard link, refreshes the queue and handles duplicates',async t=>{
  const jobs=[]
  const a=await boot(t,{handlers:{
    archive_queue:()=>jobs.slice(),
    enqueue_clipboard:()=>{
      if (!jobs.length) jobs.push({id:'a',state:'pending',url:'https://example.org/article'})
      return jobs[0]
    }
  }})
  assert.ok(!a.calls.some(c=>c.cmd==='enqueue_clipboard'))
  await a.click('pasteQueue')
  assert.ok(!a.$('newPanel'))
  assert.match(a.$('queueItems').textContent,/example.org/)
  await a.click('addBtn')
  assert.equal(a.$('save').textContent,'粘贴链接并加入归档队列')
  await a.click('save')
  assert.ok(!a.$('newPanel'))
  assert.equal(a.calls.filter(c=>c.cmd==='enqueue_clipboard').length,2)
  assert.match(a.$('status').textContent,/已在归档队列/)
  assert.equal(a.all('#queueItems li').length,1)
  assert.ok(!a.calls.some(c=>['enqueue_url','save_link','open_link'].includes(c.cmd)))
})

test('a failed paste leaves manual input available and never overrides typed links',async t=>{
  const a=await boot(t,{handlers:{
    enqueue_clipboard:()=>{throw Error('剪贴板里没有链接')},
    enqueue_url:()=>({id:'b',state:'pending'})
  }})
  await a.click('pasteQueue')
  assert.match(a.$('status').textContent,/没有链接/)
  assert.ok(a.$('items'))
  await a.click('addBtn')
  await a.click('save')
  assert.match(a.$('captureError').textContent,/没有链接/)
  await a.set('url','https://www.zhihu.com/question/12')
  assert.equal(a.$('save').textContent,'加入归档队列')
  await a.click('save')
  assert.equal(a.last('enqueue_url').url,'https://www.zhihu.com/question/12')
  assert.equal(a.calls.filter(c=>c.cmd==='enqueue_clipboard').length,2)
  const b=await boot(t,{info:{desktop:false}})
  assert.ok(!b.$('pasteQueue'))
  await b.click('addBtn')
  assert.equal(b.$('save').textContent,'加入归档队列')
})

test('app lock hides shelf on startup, unlocks with valid password and supports quick lock', async t => {
  let enabled = true
  const a = await boot(t, {handlers: {
    lock_status: () => enabled,
    unlock_app: ({password}) => password === 'secret2026',
    disable_lock_password: ({current}) => {
      if (current !== 'secret2026') throw Error('当前密码不正确')
      enabled = false
    }
  }})
  // Locked on startup: shelf must not be rendered at all
  assert.ok(a.$('lockScreen'))
  assert.ok(!a.$('library'))
  await a.set('unlockPassword', 'wrong')
  await a.click('unlockBtn')
  assert.match(a.d.querySelector('.lock-error').textContent, /不正确/)
  assert.ok(!a.$('library'))
  await a.set('unlockPassword', 'secret2026')
  await a.click('unlockBtn')
  assert.ok(!a.$('lockScreen'))
  assert.ok(a.$('library'))
  assert.ok(a.$('quickLockBtn'))
  // Quick lock immediately hides shelf again
  await a.click('quickLockBtn')
  assert.ok(a.$('lockScreen'))
  assert.ok(!a.$('library'))
})

test('pagination supports numbered page clicks, ellipsis and jump input', async t => {
  const rows = Array.from({length: 220}, (_, i) => row(i + 1)) // 11 pages
  const a = await boot(t, {rows})
  assert.equal(a.$('pageNumber').textContent, '第 1 / 11 页')
  const nums = () => a.all('#pager .page-num').map(b => b.textContent)
  assert.deepEqual(nums(), ['1', '2', '3', '4', '5', '11'])
  // Click page 4 directly
  await a.click(a.all('#pager .page-num').find(b => b.textContent === '4'))
  assert.equal(a.$('pageNumber').textContent, '第 4 / 11 页')
  // Jump to page 9 via jump input
  await a.set('jumpPage', '9')
  await a.click('jumpPageBtn')
  assert.equal(a.$('pageNumber').textContent, '第 9 / 11 页')
  assert.deepEqual(nums(), ['1', '7', '8', '9', '10', '11'])
})

test('archive views remember separate media defaults and compact mode skips image requests', async t => {
  const rows = [row(1,{site:'x.com',title:'春天'}), row(2,{images:0,site:'www.douyin.com'})]
  const a = await boot(t,{rows})
  const pick = name => a.click(a.d.querySelector('.layouts [aria-label="'+name+'"]'))
  await a.tick()
  assert.deepEqual(a.calls.filter(c=>c.cmd==='thumbnail').map(c=>c.args.id),['1'])
  assert.equal(a.all('#items .cover img').length,1)
  await pick('紧凑列表')
  assert.equal(a.all('#items .cover').length,0)
  await a.click('douyinBtn')
  assert.ok(a.$('items').classList.contains('media-grid'))
  await pick('图文列表')
  await a.click('allPlatforms')
  assert.ok(a.$('items').classList.contains('compact'))
  const b=await boot(t,{rows,storage:{...a.w.localStorage}})
  assert.equal(b.last('thumbnail'),undefined)
  await b.click('douyinBtn')
  assert.ok(b.$('items').classList.contains('list'))
  await b.click(b.d.querySelector('.layouts [aria-label="卡片网格"]'))
  await b.click(b.cards()[0])
  assert.equal(b.last('read').id,'2')
})

test('failed previews keep the article accessible and filter chips clear independently', async t => {
  const a=await boot(t,{rows:[row(1,{tags:['环境'],category:'摄影'}),row(2,{category:'摄影'})],
    handlers:{thumbnail:()=>{throw Error('no image')}}})
  await a.click('filterBtn')
  await a.set('category','摄影')
  await a.set('tag','环境')
  await a.click('filterBtn')
  assert.equal(a.cards().length,1)
  assert.equal(a.all('.cover img').length,0)
  await a.click(a.d.querySelector('[title="取消标签筛选"]'))
  assert.equal(a.$('category').value,'摄影')
  assert.equal(a.cards().length,2)
  await a.click(a.cards()[0])
  assert.equal(a.last('read').id,'1')
})

test('rapid layout changes cancel waiting thumbnail work and cap concurrent loads', async t => {
  const resolvers=[]
  const a=await boot(t,{rows:[1,2,3,4,5].map(id=>row(id)),handlers:{
    thumbnail:()=>new Promise(resolve=>resolvers.push(resolve))
  }})
  assert.equal(resolvers.length,2)
  await a.click(a.d.querySelector('[aria-label="紧凑列表"]'))
  resolvers.forEach(resolve=>resolve(null))
  await a.tick()
  assert.equal(resolvers.length,2)
  assert.equal(a.all('.cover').length,0)
  assert.equal(a.cards().length,5)
})

test('queue search and status tabs only change presentation', async t => {
  const jobs=[
    {id:'a',url:'https://x.com/test/status/9',state:'pending'},
    {id:'b',url:'https://example.org/3',state:'blocked',reason:'需确认'},
    {id:'c',url:'https://example.org/4',state:'done',snapshot_id:'1'}
  ]
  const a=await boot(t,{rows:[row(1),row(2)],handlers:{archive_queue:()=>jobs}})
  await a.click('queueBtn')
  assert.equal(a.all('#queueItems li').length,3)
  await a.set('find','Article 1')
  assert.equal(a.all('#queueItems li').length,1)
  assert.match(a.$('queueItems').textContent,/已归档/)
  await a.set('find','example.org/4')
  await a.click(a.d.querySelector('.job-actions button'))
  assert.equal(a.last('read').id,'1')
  assert.equal(a.$('nextRead').disabled,false)
  await a.click('back')
  assert.equal(a.$('find').value,'example.org/4')
  await a.set('find','')
  await a.click(a.all('.queue-tabs button')[2])
  assert.equal(a.all('#queueItems li').length,1)
  assert.match(a.$('queueItems').textContent,/需确认/)
  await a.click(a.all('.queue-tabs button')[1])
  assert.equal(a.all('#queueItems li').length,1)
  assert.match(a.$('queueItems').textContent,/x.com/)
  assert.equal(a.last('retry_archive'),undefined)
  assert.equal(a.$('pending').textContent,'2')
})

test('reader language switch is local to this article and progress follows the scroll area',async t=>{
  const a=await boot(t,{rows:[row(1,{chinese_title:'译文'}),row(2)],handlers:{
    read:({preferChinese})=>({html:'<p>example</p>',translated:preferChinese})
  }})
  await a.click(a.cards()[0])
  await a.click('toggleLanguage')
  assert.equal(a.last('read').preferChinese,true)
  assert.equal(a.w.localStorage.getItem('starfolio.readingLanguage'),null)
  const area=a.d.querySelector('.reader-scroll')
  Object.defineProperties(area,{scrollHeight:{value:900},clientHeight:{value:300}})
  area.scrollTop=150
  area.dispatchEvent(new a.w.Event('scroll'))
  assert.equal(a.$('progress').style.transform,'scaleX(0.25)')
  await a.click('nextRead')
  assert.equal(a.last('read').preferChinese,false)
  assert.equal(a.$('progress').style.transform,'scaleX(0)')
  assert.equal(a.$('toggleLanguage'),null)
})

test('X reader moves saved targets inline per post, including wrapped and shortened labels',async t=>{
  const url='https://example.org/api/introduction/'
  const short='https://t.co/test123'
  const html='<article class="post"><div class="body"><p>相关文档：<br>'+url+
    '<br><br>第二份 https://<br>example.org/doc…。</p><p><a href="'+short+'">'+url+
    '</a></p><p><a href="https://t.co/next">https://\nexample.org/doc…</a></p>'+
    '<p><a href="https://example.net">附件</a></p></div></article>'+
    '<article class="post"><div class="body"><p>'+url+'</p><p><a href="https://t.co/reply">'+url+'</a></p></div></article>'
  const a=await boot(t,{handlers:{read:()=>({html,source_url:'https://x.com/test/status/123'})}})
  await a.click(a.cards()[0])
  const doc=await a.frame()
  const [main,reply]=doc.querySelectorAll('.body')
  assert.equal(main.children.length,2)
  assert.equal(main.firstElementChild.querySelectorAll('br').length,3)
  assert.deepEqual([...main.querySelectorAll('a')].map(l=>l.getAttribute('href')),[short,'https://t.co/next','https://example.net'])
  assert.equal(main.textContent,'相关文档：'+url+'第二份 https://example.org/doc…。附件')
  assert.equal(reply.children.length,1)
  assert.equal(reply.querySelector('a').href,'https://t.co/reply')
  assert.equal(a.last('open_link'),undefined)
  await a.click(main.querySelector('p:first-child a'))
  assert.deepEqual(a.calls.filter(c=>c.cmd==='open_link').map(c=>c.args.url),[short])
})

test('plain HTTP links work in articles and replies without eating punctuation or touching markup and code',async t=>{
  const html='<header>https://header.example</header><article class="post"><div class="body">'+
    '<p>文档（https://example.org/wiki/Foo_(bar)），再看 https://site.example/中文?x=1&amp;y=2#top。</p>'+
    '<p><a href="https://old.example/">https://display.example/</a></p>'+
    '<code>https://code.example</code><pre>https://pre.example</pre>'+
    '<p>javascript:alert(1) file:///tmp/test https://me:pass@site.example/ https://... https://example.org/long…</p></div></article>'+
    '<article class="post"><div class="body"><p>(http://other.example/a). &lt;img onerror=bad&gt;</p></div></article>'
  const a=await boot(t,{handlers:{read:()=>({html,source_url:'https://example.org/blog'})}})
  await a.click(a.cards()[0])
  const doc=await a.frame()
  assert.deepEqual([...doc.querySelectorAll('a')].map(l=>l.getAttribute('href')),[
    'https://example.org/wiki/Foo_(bar)','https://site.example/中文?x=1&y=2#top','https://old.example/','http://other.example/a'])
  assert.equal(doc.querySelector('img,a a'),null)
  assert.equal(doc.querySelector('.body p').textContent,'文档（https://example.org/wiki/Foo_(bar)），再看 https://site.example/中文?x=1&y=2#top。')
  await a.click(doc.querySelector('article:last-child a'))
  assert.equal(a.last('open_link').url,'http://other.example/a')
})

test('every line of a wrapped reader link opens the saved URL via the parent click layer',async t=>{
  const url='https://docs.example.org/guide'
  const html='<article class="post"><div class="body"><p>'+url+'</p></div></article>'
  const a=await boot(t,{handlers:{read:()=>({html})}})
  await a.click(a.cards()[0])
  const frame=a.$('frame')
  const doc=frame.contentDocument
  doc.open()
  doc.write(frame.srcdoc)
  doc.close()
  doc.defaultView.HTMLAnchorElement.prototype.getClientRects=()=>[
    {top:32,left:20,width:82,height:19},{top:51,left:20,width:41,height:19}
  ]
  frame.dispatchEvent(new a.w.Event('load'))
  await a.tick()
  const layers=a.all('.frame-link')
  assert.equal(layers.length,2)
  assert.equal(layers[1].style.top,'51px')
  for (const layer of layers) await a.click(layer)
  assert.deepEqual(a.calls.filter(c=>c.cmd==='open_link').map(c=>c.args.url),[url,url])
})
