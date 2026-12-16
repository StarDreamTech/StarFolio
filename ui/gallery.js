'use strict';

// Runs in the parent window. The reader itself stays sandboxed with scripts disabled.
function mountGalleries(doc, root, load) {
  const make=(tag,cls)=>{
    const el=doc.createElement(tag);
    el.className=cls;
    return el;
  };
  const button=(label,cls,symbol)=>{
    const b=make('button',cls);
    b.type='button';
    b.title=label;
    b.setAttribute('aria-label',label);
    b.textContent=symbol;
    return b;
  };
  function album(images) {
    const count=images.length;
    const gallery=make('figure','album');
    gallery.setAttribute('aria-label',count>1?'组图预览':'图片预览');
    images[0].before(gallery);
    const stage=make('div','album-stage');
    const zoom=button('放大图片','album-zoom','');
    const number=make('span','album-index');
    number.setAttribute('aria-live','polite');
    const rail=make('div','album-rail');
    const prev=button('上一张','album-step prev','‹');
    const next=button('下一张','album-step next','›');
    const enlarge=button('查看大图','album-expand','⤢');
    const close=button('关闭大图 (Esc)','album-close','×');
    const overlay=make('dialog','album-overlay');
    const full=button('切换原尺寸','album-full','');
    const enlarged=make('img','album-original');
    const counter=make('span','album-index');
    const left=button('上一张','album-step prev','‹');
    const right=button('下一张','album-step next','›');
    full.append(enlarged);
    overlay.append(full,close,counter);
    stage.append(zoom,enlarge);
    gallery.append(stage);
    if(count>1){
      stage.append(prev,next,number);
      gallery.append(rail);
      overlay.append(left,right);
    }
    doc.body.append(overlay);
    let index=0;
    const thumbs=images.map((image,i)=>{
      image.remove();
      image.loading='eager';
      image.draggable=false;
      if(count===1)return;
      const thumb=button('第 '+(i+1)+' 张','album-thumb','');
      const small=image.cloneNode();
      small.alt='';
      small.removeAttribute('data-local');
      thumb.append(small);
      thumb.onclick=()=>select(i);
      rail.append(thumb);
      return {thumb,small};
    });
    function paintFull(){
      full.classList.remove('actual');
      full.scrollTo(0,0);
      enlarged.alt=images[index].alt;
      enlarged.removeAttribute('src');
      const selected=images[index];
      load(selected).then(()=>{
        if(selected===images[index]&&selected.hasAttribute('src'))enlarged.src=selected.src;
      });
    }
    function revealThumb(){
      const selected=thumbs[index].thumb;
      const offset=selected.offsetLeft;
      if(offset<rail.scrollLeft||offset+selected.offsetWidth>rail.scrollLeft+rail.clientWidth)
        rail.scrollLeft=offset-(rail.clientWidth-selected.offsetWidth)/2;
    }
    function select(i,initial=false) {
      index=(i+count)%count;
      const active=images[index];
      zoom.replaceChildren(active);
      number.textContent=counter.textContent=(index+1)+' / '+count;
      if(!initial)load(active);
      if(overlay.open)paintFull();
      if(count===1)return;
      thumbs.forEach(({thumb},n)=>thumb.setAttribute('aria-pressed',String(n===index)));
      if(!initial)revealThumb();
    }
    function keys(e){
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
      e.preventDefault();
      select(index+(e.key==='ArrowRight'?1:-1));
      if(rail.contains(e.target))thumbs[index].thumb.focus({preventScroll:true});
    }
    if(count>1){
      new ResizeObserver(revealThumb).observe(rail);
      gallery.addEventListener('keydown',keys);
      overlay.addEventListener('keydown',keys);
      prev.onclick=left.onclick=()=>select(index-1);
      next.onclick=right.onclick=()=>select(index+1);
    }
    zoom.onclick=enlarge.onclick=()=>{
      overlay.showModal();
      doc.documentElement.classList.add('viewing-photo');
      paintFull();close.focus();
    };
    close.onclick=()=>overlay.close();
    overlay.addEventListener('close',()=>{
      doc.documentElement.classList.remove('viewing-photo');
      enlarged.removeAttribute('src');
    });
    full.onclick=e=>{
      if(e.target!==enlarged&&e.detail!==0){overlay.close();return}
      const rect=enlarged.getBoundingClientRect();
      const x=e.detail?(e.clientX-rect.left)/rect.width:.5,y=e.detail?(e.clientY-rect.top)/rect.height:.5;
      if(full.classList.toggle('actual')){
        full.scrollLeft=x*enlarged.offsetWidth-full.clientWidth/2;
        full.scrollTop=y*enlarged.offsetHeight-full.clientHeight/2;
      }
    };
    select(0,true);
    return async()=>{
      await load(images[index]);
      if(count===1)return;
      for(const [i,{small}] of thumbs.entries()){
        if(!gallery.isConnected)return;
        await load(images[i]);
        if(images[i].hasAttribute('src'))small.src=images[i].src;
        else small.alt=String(i+1);
      }
    };
  }
  const groups=new Map();
  const title=root.querySelector('header h1')?.textContent.trim();
  const first=root.querySelector('.post .body > p:first-child');
  if(first?.textContent.trim()===title&&first?.childElementCount===0&&first.nextElementSibling?.matches('img.illustration'))first.hidden=true;
  // Only consecutive illustrations share a gallery. Text, links, emoji and replies
  // keep their positions and never become part of a neighbouring group.
  for(const image of root.querySelectorAll('.body img.illustration[data-local]')){
    if(!image.isConnected||image.closest('a,.album'))continue;
    const images=[image];
    let sibling=image.nextSibling;
    while(sibling){
      if(sibling.nodeType===3&&!sibling.textContent.trim()){sibling=sibling.nextSibling;continue}
      if(!sibling.matches?.('img.illustration[data-local]'))break;
      images.push(sibling);
      sibling=sibling.nextSibling;
    }
    const start=album(images);
    groups.set(image.closest('.album'),start);
  }
  return groups;
}
