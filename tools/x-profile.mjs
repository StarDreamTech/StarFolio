// Invoked by the local desktop build via ego-browser nodejs. All inputs are
// JSON values supplied by Rust. No external page text is evaluated as code.
const options = __STARFOLIO_OPTIONS__;
const readScreen = __STARFOLIO_EXTRACT__;
const {handle,limit,known}=options;
const base='https://x.com/'+handle;
const task=await createTaskSpace('StarFolio '+options.run);
const page=task.page('p1');
const posts=[];
let stopped=false;
async function load(url) {
  await page.goto(url,{timeout:25000});
  await page.waitForFunction(()=>document.querySelector('article[data-testid="tweet"]')||
    document.querySelector('[data-testid="error-detail"],input[autocomplete="username"],[data-testid="LoginForm_Login_Button"]'),
    undefined,{timeout:12000});
  const location=new URL(await page.url());
  if(location.origin!=='https://x.com'||location.pathname.toLowerCase()!==new URL(url).pathname.toLowerCase())
    throw Error('Unexpected page');
}
async function visible() {
  const restricted=await page.evaluate(()=>!!document.querySelector(
    'input[autocomplete="username"],[data-testid="error-detail"],[data-testid="icon-lock"],[data-testid="LoginForm_Login_Button"],iframe[src*="captcha"]'));
  if(restricted)throw Error('Unavailable');
  return page.evaluate(readScreen);
}
async function advance(){
  const last=await page.evaluate(()=>{
    const href=[...document.querySelectorAll('article time')].at(-1)?.closest('a')?.pathname;
    window.scrollBy(0,Math.round(innerHeight*.8));
    return href||'';
  });
  await page.waitForFunction(old=>[...document.querySelectorAll('article time')].at(-1)?.closest('a')?.pathname!==old,
    last,{timeout:1200}).catch(()=>{});
}
try {
  await load(base);
  const ids=new Set(),seen=new Set(known);
  for(let i=0;i<12&&ids.size<limit;i++){
    const batch=await visible();
    if(!batch?.posts?.length&&i===0)throw Error('Profile unavailable');
    for(const post of batch?.posts||[]){
      if(ids.size>=limit)break;
      if(/^\d{1,19}$/.test(post.id)&&!seen.has(post.id))ids.add(post.id);
    }
    if(ids.size<limit&&i<11)await advance();
  }
  for(const id of ids){
    await load(base+'/status/'+id);
    // Wait for the target post, not an earlier article in the same thread.
    await page.waitForFunction(id=>[...document.querySelectorAll('article time')].some(t=>
      t.closest('a')?.pathname.endsWith('/status/'+id)),id,{timeout:12000});
    const post=await visible();
    if(!post||post.id!==id)throw Error('No original');
    if(post.format!=='article'){
      const slots=new Map();
      function collectImages(row){
        for(const image of row.images)slots.set(new URL(image.url).pathname,image);
      }
      collectImages(post);
      let stable=0,required=0;
      for(let n=0;n<8;n++){
        const since=await page.evaluate(()=>performance.now());
        await page.waitForFunction(({id,since})=>{
          const el=[...document.querySelectorAll('article time')].find(t=>t.closest('a')?.pathname.endsWith('/status/'+id))?.closest('article');
          return performance.now()-since>=350 && el && [...el.querySelectorAll('img')].every(img=>img.complete);
        },{id,since},{timeout:800}).catch(()=>{});
        const later=await visible();
        if(!later||later.id!==id)throw Error('No original');
        const before=slots.size;
        collectImages(later);
        const expected=await page.evaluate(id=>{
          let highest=0;
          for(const a of document.querySelectorAll('article a[href*="/photo/"]')){
            const parts=a.pathname.split('/');
            if(parts[3]===id&&parts[4]==='photo')highest=Math.max(highest,Number(parts[5])||0);
          }
          return highest;
        },id);
        required=Math.max(required,expected);
        stable=before===slots.size&&slots.size>=required?stable+1:0;
        if(stable>=3)break;
      }
      if(stable<3)throw Error('Carousel incomplete');
      post.images=[...slots.values()].sort((a,b)=>(a.position??Infinity)-(b.position??Infinity));
    }
    const comments=new Map(post.comments.map(c=>[c.id,c]));
    for(let n=0;n<4;n++){
      if(await page.evaluate(()=>[...document.querySelectorAll('[data-testid="primaryColumn"] [role="heading"]')]
        .some(e=>/^(discover more|more posts|you might like|发现更多|更多帖子|你可能喜欢)$/i.test(e.textContent.trim()))))break;
      await advance();
      const next=await visible();
      if(!next||next.id!==id)break;
      for(const row of next.comments)comments.set(row.id,row);
    }
    post.comments=[...comments.values()];
    posts.push(post);
  }
} catch {
  stopped=true;
} finally {
  if(task.spaceId!==0&&task.ownership==='agent')await task.finish({keep:[]});
}
console.log('STARFOLIO_RESULT '+JSON.stringify({format:'starfolio.x-profile.v1',handle,posts,stopped}));
