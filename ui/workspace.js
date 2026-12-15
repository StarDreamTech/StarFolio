'use strict';
const icon=name=>{
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use=document.createElementNS(svg.namespaceURI,'use');
  svg.setAttribute('aria-hidden','true');use.setAttribute('href','#i-'+name);svg.append(use);
  return svg;
};
const portraits=new Map();
function portrait(s){
  const el=document.createElement('span');
  el.className='portrait'+(isX(s)?' social':'');
  el.append(icon(isX(s)?'x':s.kind==='本机图片'?'image':'post'));
  const name=s.avatar_file;
  if(name){
    if(!portraits.has(name)){
      if(portraits.size>=80)portraits.delete(portraits.keys().next().value);
      portraits.set(name,invoke('avatar_image',{name}).catch(()=>null));
    }
    portraits.get(name).then(src=>{
      if(!src)return;
      const image=new Image();image.alt='';image.onload=()=>el.replaceChildren(image);image.src=src;
    });
  }
  return el;
}
function decorateCard(button,s,meta){
  const stats=document.createElement('span');stats.className='stats';
  const byDate=['published','oldest'].includes(sortMode());
  const date=byDate
    ? (Number.isFinite(Date.parse(s.published))?'发布于 '+displayTime(s.published).slice(0,16):'发布时间未记录')
    : '归档于 '+displayTime(s.saved)?.slice(0,16);
  const tags=(s.tags||[]).slice(0,2).map(x=>'#'+x);
  button.title=meta.textContent+' · '+[s.category,...(s.tags||[])].join(' · ');
  meta.textContent=[s.author?.label,s.site,date,...tags].filter(Boolean).join('  ·  ');
  if(s.missing_images+s.missing_posts){
    const warning=document.createElement('em');warning.textContent='部分缺失';stats.append(warning);
  }
  if(s.images)stats.append(icon('image'),String(s.images));
  if(s.posts>1)stats.append(icon('message'),String(s.posts-1));
  button.append(portrait(s),stats,icon('next'));
}
const sections={all:'全部归档',x:'X 博主备份',article:'文章与讨论',queue:'归档队列'};
function switchView(next,filter,value){
  section=next;page=1;
  for(const k of [...facets,'author','find'])$(k).value='';
  $('sort').value=next==='x'?'published':'saved';
  $('queuePanel').open=next==='queue';$('queuePanel').hidden=next!=='queue';
  $('shelf').hidden=next==='queue';$('find').disabled=next==='queue';
  $('shelfTitle').textContent=sections[next];
  if(filter){
    if(filter==='author')authorOptions(catalog.filter(isX));
    $(filter).value=value;
  }
  toggleFilters(false);
  cards();window.scrollTo(0,0);
}
for(const name of Object.keys(sections))$(name+'Btn').onclick=()=>switchView(name);
function groupButtons(element,key,rows,limit){
  const map=new Map();
  for(const s of rows){
    const value=key==='author'?s.author?.key:s.category;
    if(!value)continue;
    if(!map.has(value))map.set(value,{value,s,n:0});
    map.get(value).n++;
  }
  const groups=[...map.values()].sort((a,b)=>b.n-a.n);
  $(element).replaceChildren(...groups.slice(0,limit).map(({s,value,n})=>{
    const author=key==='author',button=document.createElement('button');
    const text=document.createElement('b'),count=document.createElement('span');
    text.textContent=author?s.author.label:value;
    button.title=text.textContent;count.textContent=n;
    button.setAttribute('aria-pressed',String($(key).value===value));
    button.append(author?portrait(s):icon('folder'),text,count);
    button.onclick=()=>switchView(author?'x':'all',key,value);
    return button;
  }));
  return groups.length;
}
function navigation(){
  const x=catalog.filter(isX);
  $('total').textContent=catalog.length;
  $('xCount').textContent=x.length;
  $('articles').textContent=catalog.length-x.length;
  $('groupTitle').hidden=!groupButtons('authors','author',x,section==='x'?Infinity:5);
  $('groupTitle').textContent=section==='x'?'全部博主':'常读博主';
  groupButtons('categories','category',catalog,Infinity);
  for(const name of Object.keys(sections))$(name+'Btn').setAttribute('aria-pressed',String(name===section));
  $('xPanel').hidden=section!=='x';
  const authors=new Set(currentRows.map(authorKey));
  $('xTitle').textContent=authors.size===1?currentRows[0].author?.label||'未署名':authors.size+' 位博主';
  $('xStats').textContent=currentRows.length+' 篇主帖 · '+currentRows.reduce((a,s)=>a+Math.max(0,s.posts-1),0).toLocaleString()+' 条回复 · '+currentRows.reduce((a,s)=>a+s.images,0)+' 张图片';
  const filters=[...facets,'author'].filter(k=>$(k).value).length;
  $('filterBtn').lastChild.textContent=filters?'筛选 · '+filters:'筛选';
  if(filters&&matchMedia('(max-width:690px)').matches)toggleFilters(true);
}
function toggleFilters(on){
  $('filters').hidden=!on;
  $('filterBtn').setAttribute('aria-expanded',String(on));
}
$('filterBtn').onclick=()=>toggleFilters($('filters').hidden);
$('sort').onchange=searchShelf;
$('addBtn').onclick=()=>{$('newPanel').showModal();$('url').focus()};
$('readerSettings').onclick=()=>$('aboutBtn').click();
for(const el of document.querySelectorAll('dialog .close:not(#dismissAbout)'))el.onclick=()=>el.closest('dialog').close();
function preferenceLabels(){
  $('langValue').textContent=({system:'跟随系统','zh-Hans':'中文优先',original:'原文优先'})[readingLanguage];
  $('zoneValue').textContent=displayZone==='Asia/Shanghai'?'北京时间':displayZone||'跟随系统';
}
preferenceLabels();
for(const name of ['zone','language'])$(name+'Panel').addEventListener('close',preferenceLabels);
document.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]')||!(e.metaKey||e.ctrlKey))return;
  if(e.key===','){e.preventDefault();$('aboutBtn').click()}
  if(e.key.toLowerCase()==='k'&&!active){e.preventDefault();if(section==='queue')switchView('all');$('find').focus()}
});
$('newX').onclick=$('backupBtn').onclick=()=>{
  $('newPanel').close();
  if(!$('runBackup').disabled)$('handle').value=$('author').value?currentRows[0]?.author?.label.match(/@\w+/)?.[0]||'':'';
  if(!$('runBackup').disabled)$('profileNote').textContent='';$('profilePanel').showModal();
};
$('bookmark').onclick=()=>invoke('open_bookmark').catch(e=>$('profileNote').textContent=String(e));
function profileHandle(){
  const match=$('handle').value.trim().match(/^(?:https:\/\/(?:www\.)?(?:x|twitter)\.com\/|@)?(\w{1,20})\/?$/i);
  if(!match){$('profileNote').textContent='请输入 @账号或完整的 X 主页链接。';return}
  return match[1];
}
$('openProfile').onclick=()=>{
  const handle=profileHandle();
  if(handle)invoke('open_link',{url:'https://x.com/'+handle}).catch(e=>$('profileNote').textContent=String(e));
};
$('profileForm').onsubmit=async e=>{
  e.preventDefault();
  if($('direct').hidden)return $('openProfile').click();
  const handle=profileHandle();
  if(!handle||$('runBackup').disabled)return;
  $('runBackup').disabled=$('handle').disabled=$('batchSize').disabled=true;
  $('profileNote').textContent='正在备份 @'+handle+'，可以关闭此面板继续阅读。请保持星藏运行。';
  try{
    const result=await invoke('backup_profile',{handle,limit:Number($('batchSize').value)});
    await refresh();
    if($('profilePanel').open){
      $('profilePanel').close();
      switchView('x');
      $('find').value='@'+handle;
      searchShelf();
    }
    status(result);
  }catch(e){
    $('profileNote').textContent=String(e);
    if(!$('profilePanel').open)status(String(e));
    await refresh().catch(()=>{});
  }finally{$('runBackup').disabled=$('handle').disabled=$('batchSize').disabled=false}
};
$('profileImport').onclick=$('importBtn').onclick=()=>{
  $('profilePanel').close();$('imports').showModal();
};
$('pickFile').onclick=()=>$('file').click();
let importing=false;
$('imports').addEventListener('cancel',e=>{if(importing)e.preventDefault()});
async function runImport(action){
  if(importing)return;
  importing=true;
  const buttons=$('imports').querySelectorAll('button');
  for(const b of buttons)b.disabled=true;
  $('importState').textContent='正在读取备份，请稍候…';
  try{
    const result=await action();
    if(!result){$('importState').textContent='';return}
    await refresh();
    $('imports').close();$('origin').value='';$('importState').textContent='';
    switchView(result.section||'all');
    if(result.id)await read(result.id);
    status(result.message);
  }catch(e){$('importState').textContent='导入未完成，可修正后重试。'+e;await refresh().catch(()=>{})}
  finally{importing=false;for(const b of buttons)b.disabled=false;$('file').value=''}
}
$('pickFolder').onclick=()=>runImport(async()=>{
  const message=await invoke('import_directory');
  return message?{message,section:message.startsWith('@')?'x':'all'}:null;
});
$('file').onchange=()=>runImport(async()=>{
  const file=$('file').files[0];if(!file)return;
  if(file.size>16*1024*1024)throw Error('文件超过 16 MiB');
  const content=await file.text();
  const data=content.trimStart().startsWith('{')?JSON.parse(content):null;
  if(data?.format==='starfolio.x-profile.v1'){
    const r=await invoke('import_profile',{content});
    return {section:'x',message:`@${r.handle} · 新增 ${r.added} 篇，已有 ${r.skipped} 篇，缺图 ${r.missing_images} 处`};
  }
  if(data?.source?.type==='x')throw Error('请选择「选择目录」并导入整个博主文件夹。');
  const url=data?.url||$('origin').value.trim();
  if(!url)throw Error('请填写原文链接，再选择文件。');
  const s=await invoke('import_file',{url,content});
  return {id:s.id,message:'归档已导入。'};
});
