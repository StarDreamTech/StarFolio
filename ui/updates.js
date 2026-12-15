'use strict';
(() => {
  const panel=$('aboutPanel'), auto=$('autoUpdate'), check=$('checkUpdate'), install=$('installUpdate');
  const close=$('dismissAbout'), state=$('updateState'), pref='starfolio.autoUpdate';
  let homebrew=false,supported=false, busy=false, version, current;
  const sync=()=>{check.disabled=busy; install.disabled=busy; close.disabled=busy; install.hidden=!version};
  const show=()=>{if(!panel.open)panel.showModal()};
  $('aboutBtn').onclick=show;
  $('githubBtn').onclick=()=>invoke('open_link',{url:'https://github.com/StarDreamTech/StarFolio'}).catch(e=>status('无法打开 GitHub：'+e,true));
  close.onclick=()=>{if(!busy)panel.close()};
  panel.addEventListener('cancel',event=>{if(busy)event.preventDefault()});
  auto.onchange=()=>{
    try{window.localStorage.setItem(pref,auto.checked?'on':'off')}
    catch{state.textContent='无法记住自动检查设置。'}
  };
  async function checkNow(automatic){
    if(!supported||busy)return;
    busy=true; version=null; sync(); state.textContent='正在检查更新…';
    try{
      version=await invoke('check_update');
      state.textContent=version?`发现新版本 ${version}。安装前会校验更新包的签名。`:'已是最新版本。';
      if(homebrew&&version){
        state.textContent=`发现 ${version}，将通过 Homebrew 升级并校验安装结果。`;
        $('versionHint').textContent='有新版本';
      }else if(homebrew)$('versionHint').textContent='v'+current;
      if(version&&automatic&&!homebrew)show();
    }catch(e){state.textContent='检查更新失败：'+e}
    finally{busy=false;sync()}
  }
  check.onclick=()=>checkNow(false);
  install.onclick=async()=>{
    if(busy||!version)return;
    if($('runBackup').disabled){state.textContent='请等待博主备份完成后再更新。';return}
    busy=true;sync();state.textContent=homebrew?'正在通过 Homebrew 升级并校验，完成后会自动重启…':'正在下载并校验签名，完成后将重启…';
    try{await invoke('install_update',{version})}
    catch(e){version=null;state.textContent='未能安装更新，请重新检查：'+e;busy=false;sync()}
  };
  invoke('app_info').then(info=>{
    $('appVersion').textContent=`版本 ${info.version}`;
    $('direct').hidden=!info.ego;
    $('pickFolder').hidden=info.desktop===false;
    current=info.version;
    homebrew=info.homebrew;
    supported=info.update_supported;
    $('versionHint').textContent='v'+info.version;
    if(homebrew)$('appVersion').textContent+=' · Homebrew';
    $('autoUpdateRow').hidden=check.hidden=!supported;
    if(!supported){state.textContent='此安装包未启用应用内更新。';return}
    state.textContent='可手动检查；启用自动检查后，仅在启动时访问 GitHub。';
    if(homebrew)state.textContent='通过 Homebrew 更新。自动检查会在启动时及每 24 小时访问安装源。';
    try{auto.checked=window.localStorage.getItem(pref)==='on'}catch{/* Opt-out by default. */}
    if(homebrew)setInterval(()=>{if(auto.checked)checkNow(true)},86400000);
    if(auto.checked)return checkNow(true);
  }).catch(e=>{state.textContent='无法读取更新设置：'+e});
})();
