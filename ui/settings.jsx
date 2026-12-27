import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke, preference } from './common'
import { Icon, Panel } from './controls'
import { autoLockOptions, LockPanel } from './lock'

export function useUpdates(show) {
  const [info, setInfo] = useState({})
  const [auto, setAuto] = useState(() => preference('autoUpdate') === 'on')
  const [message, setMessage] = useState('')
  const [version, setVersion] = useState(null)
  const [busy, setBusy] = useState(false)
  const checking = useRef(false)
  const check = useCallback(async (app, automatic) => {
    if (checking.current || !app.update_supported) return
    checking.current = true
    setBusy(true)
    setVersion(null)
    setMessage('正在检查更新…')
    try {
      const next = await invoke('check_update')
      setVersion(next)
      if (!next) setMessage('已是最新版本。')
      else if (app.homebrew) setMessage('发现 ' + next + '，将通过 Homebrew 升级并校验安装结果。')
      else {
        setMessage('发现新版本 ' + next + '。安装前会校验更新包的签名。')
        if (automatic) show('settings')
      }
    } catch(e) {setMessage('检查更新失败：' + e)}
    finally {checking.current = false; setBusy(false)}
  }, [show])
  useEffect(() => {
    invoke('app_info').then(app => {
      setInfo(app)
      if (!app.update_supported) return setMessage('此安装包未启用应用内更新。')
      setMessage(app.homebrew ? '通过 Homebrew 更新。自动检查会在启动时及每 24 小时访问安装源。'
        : '可手动检查，启用自动检查后，仅在启动时访问 GitHub。')
      if (preference('autoUpdate') === 'on') check(app, true)
    }).catch(e => setMessage('无法读取更新设置：' + e))
  }, [check])
  useEffect(() => {
    if (!info.homebrew || !auto) return
    const timer = setInterval(() => check(info, true), 86400000)
    return () => clearInterval(timer)
  }, [info, auto, check])
  async function install(backup) {
    if (!version || checking.current) return
    if (backup) return setMessage(backup.profile ? '请等待博主备份完成后再更新。' : backup.state === 'douyin_queued' ? '请等待抖音图文备份完成后再更新。' : '请等待公众号文章备份完成后再更新。')
    checking.current = true
    setBusy(true)
    setMessage(info.homebrew ? '正在通过 Homebrew 升级并校验，完成后会自动重启…' : '正在下载并校验签名，完成后将重启…')
    try {await invoke('install_update', {version})}
    catch(e) {
      setVersion(null)
      checking.current = false
      setBusy(false)
      setMessage('未能安装更新，请重新检查：' + e)
    }
  }
  function toggle(event) {
    setAuto(event.target.checked)
    try {localStorage.setItem('starfolio.autoUpdate', event.target.checked ? 'on' : 'off')}
    catch {setMessage('无法记住自动检查设置。')}
  }
  const hint = version ? '有新版本' : info.version ? 'v' + info.version : ''
  return {info, hint, version, auto, busy, message, toggle, install, check:() => check(info, false)}
}

const languages = {system:'跟随系统', 'zh-Hans':'中文优先', original:'原文优先'}
const zones = {'':'跟随系统', 'Asia/Shanghai':'北京时间（亚洲／上海）', UTC:'UTC（协调世界时）'}
function Preference({name, title, field, value, options, help, save, close}) {
  return <Panel id={name+'Panel'} title={title} close={close}>
    <form onSubmit={event => {
      event.preventDefault()
      save(field, new FormData(event.currentTarget).get(field))
      close()
    }}>
      <p>{help}</p>
      <label>{title}<select id={name === 'zone' ? 'timeZone' : field} name={field} defaultValue={value}>
        {Object.entries(options).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <div className="row"><button id={name === 'zone' ? 'saveZone' : 'saveLanguage'}>应用</button></div>
    </form>
  </Panel>
}

export function Settings({updates, backup, path, language, zone, save, status, close, lockEnabled, autoLock, setAutoLock, onLockChange}) {
  const {info, version, auto, busy, message, toggle, install, check} = updates
  const [sub, setSub] = useState('')
  const dismiss = () => setSub('')
  const available = sub === 'zone' ? Intl.supportedValuesOf?.('timeZone') ||
    ['Asia/Tokyo','America/New_York','America/Los_Angeles','Europe/London','Australia/Sydney'] : []
  return <Panel id="aboutPanel" title="设置" close={close} busy={busy}>
    <h3>隐私与安全</h3><div className="settings">
      <button id="lockBtn" onClick={() => setSub('lock')}><Icon name="lock"/>锁屏密码<span>{lockEnabled ? '已开启' : '未设置'}</span><Icon name="next"/></button>
      {lockEnabled && <button id="autoLockBtn" onClick={() => setSub('autoLock')}><Icon name="clock"/>自动锁屏<span>{autoLockOptions[autoLock] || autoLockOptions['5']}</span><Icon name="next"/></button>}
    </div>
    <h3>阅读偏好</h3><div className="settings">
      <button id="languageBtn" onClick={() => setSub('language')}><Icon name="language"/>阅读语言<span>{languages[language]}</span><Icon name="next"/></button>
      <button id="zoneBtn" onClick={() => setSub('zone')}><Icon name="clock"/>显示时区<span>{zone === 'Asia/Shanghai' ? '北京时间' : zone || '跟随系统'}</span><Icon name="next"/></button>
    </div>
    <h3>本机资料夹</h3><p id="location">{path}</p>
    <h3>关于与更新</h3>
    <div className="about">
      <img src="logo.png" alt=""/><div><b>星藏 StarFolio</b><small id="appVersion">版本 {info.version}{info.homebrew && ' · Homebrew'}</small></div>
      <button className="quiet" id="githubBtn" onClick={() => invoke('open_link',{url:'https://github.com/StarDreamTech/StarFolio'}).catch(e => status('无法打开 GitHub：'+e,true))}>GitHub ↗</button>
    </div>
    <p id="updateState" role="status">{message}</p>
    {info.update_supported && <div className="row">
      <label><input id="autoUpdate" type="checkbox" checked={auto} onChange={toggle}/> 自动检查更新</label>
      <button className="quiet" id="checkUpdate" disabled={busy} onClick={check}>检查更新</button>
      {version && <button id="installUpdate" disabled={busy} onClick={() => install(backup)}>更新并重启</button>}
    </div>}
    {sub === 'lock' && <LockPanel enabled={lockEnabled} autoLock={autoLock} setAutoLock={setAutoLock}
      onChange={onLockChange} status={status} close={dismiss}/>}
    {sub === 'autoLock' && <Preference name="autoLock" field="autoLock" title="自动锁屏" value={autoLock}
      options={autoLockOptions} help="开启锁屏密码后，可按无操作时长或切出窗口自动锁定。" save={(_, v) => setAutoLock(v)} close={dismiss}/>}
    {sub === 'language' && <Preference name="language" field="readingLanguage" title="阅读语言" value={language}
      options={languages} help="可优先显示已有中文译文，未收录译文时显示原文。" save={save} close={dismiss}/>}
    {sub === 'zone' && <Preference name="zone" field="displayTimeZone" title="显示时区" value={zone}
      options={{...zones, ...Object.fromEntries([zone,...available].filter(z => !(z in zones)).map(z => [z,z]))}}
      help="统一显示书架归档时间和主帖、评论的发布时间。" save={save} close={dismiss}/>}
  </Panel>
}
