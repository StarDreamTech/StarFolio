import { useEffect, useRef, useState } from 'react'
import { invoke } from './common'
import { Icon, Panel } from './controls'

export const autoLockOptions = {
  '5': '5 分钟无操作后',
  '1': '1 分钟无操作后',
  '15': '15 分钟无操作后',
  blur: '切出窗口时立即锁定',
  '0': '仅启动与手动锁定',
}

export function LockScreen({onUnlock}) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef(null)

  useEffect(() => {input.current?.focus()}, [])

  async function submit(event) {
    event.preventDefault()
    if (!password || busy) return
    setBusy(true)
    setError('')
    try {
      const ok = await invoke('unlock_app', {password})
      if (ok) {
        setPassword('')
        onUnlock()
      } else {
        setError('密码不正确，请重试。')
        setPassword('')
        input.current?.focus()
      }
    } catch (e) {
      setError('解锁失败：' + e)
    } finally {
      setBusy(false)
    }
  }

  return <section id="lockScreen" aria-label="星藏已锁定">
    <form className="lock-card" onSubmit={submit}>
      <img src="logo.png" alt=""/>
      <h1>星藏已锁定</h1>
      <p>输入锁屏密码后继续查看本机收藏</p>
      <input
        ref={input}
        id="unlockPassword"
        type="password"
        placeholder="输入锁屏密码"
        aria-label="锁屏密码"
        autoComplete="current-password"
        value={password}
        onChange={e => {setPassword(e.target.value); setError('')}}
        disabled={busy}
      />
      {error && <p className="lock-error" role="alert">{error}</p>}
      <button id="unlockBtn" type="submit" disabled={busy || !password}>
        <Icon name="lock"/>{busy ? '正在验证…' : '解锁'}
      </button>
    </form>
  </section>
}

export function LockPanel({enabled, autoLock, setAutoLock, onChange, status, close}) {
  const [mode, setMode] = useState(enabled ? 'change' : 'enable')
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (mode === 'disable') {
      if (!current) return setError('请输入当前锁屏密码。')
      setBusy(true)
      try {
        await invoke('disable_lock_password', {current})
        onChange(false)
        status('已关闭锁屏密码。')
        close()
      } catch (e) {
        setError(String(e))
      } finally {
        setBusy(false)
      }
      return
    }
    if (enabled && !current) return setError('请输入当前锁屏密码。')
    if (next.length < 4 || next.length > 64) return setError('新密码长度须为 4–64 位。')
    if (next !== confirm) return setError('两次输入的新密码不一致。')
    setBusy(true)
    try {
      await invoke('set_lock_password', {current: enabled ? current : null, password: next})
      onChange(true)
      status(enabled ? '已修改锁屏密码。' : '已开启锁屏密码，下次启动或按 ⌘L 即可锁定。')
      close()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return <Panel id="lockPanel" title="锁屏密码" close={close} busy={busy}>
    {enabled && <div className="row lock-tabs">
      <button type="button" className={mode === 'change' ? '' : 'quiet'} onClick={() => {setMode('change'); setError('')}}>修改密码</button>
      <button type="button" className={mode === 'disable' ? '' : 'quiet'} onClick={() => {setMode('disable'); setError('')}}>关闭锁屏</button>
    </div>}
    <form onSubmit={submit}>
      <p>{enabled
        ? (mode === 'disable' ? '关闭后打开星藏将直接进入书架。' : '密码仅以加盐哈希保存在本机资料夹，忘记后可删除资料夹中的 lock.json 重置。')
        : '开启后，启动星藏、按 ⌘L 或达到自动锁屏条件时会隐藏书架内容，需输入密码解锁。'}</p>
      {enabled && <label>当前密码
        <input id="currentLockPassword" type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" required/>
      </label>}
      {mode !== 'disable' && <>
        <label>新密码（4–64 位）
          <input id="newLockPassword" type="password" value={next} onChange={e => setNext(e.target.value)} minLength={4} maxLength={64} autoComplete="new-password" required/>
        </label>
        <label>确认新密码
          <input id="confirmLockPassword" type="password" value={confirm} onChange={e => setConfirm(e.target.value)} minLength={4} maxLength={64} autoComplete="new-password" required/>
        </label>
      </>}
      {mode !== 'disable' && <label>自动锁屏
        <select id="autoLockSelect" value={autoLock} onChange={e => setAutoLock(e.target.value)}>
          {Object.entries(autoLockOptions).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>}
      {error && <p className="lock-error" role="alert">{error}</p>}
      <div className="row">
        <button id="saveLockBtn" type="submit" disabled={busy}>
          {busy ? '正在保存…' : mode === 'disable' ? '确认关闭锁屏' : enabled ? '保存新密码' : '启用锁屏密码'}
        </button>
      </div>
    </form>
  </Panel>
}
