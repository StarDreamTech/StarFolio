import { useLayoutEffect, useRef } from 'react'

export function Icon({name}) {
  return <svg aria-hidden="true"><use href={'#i-' + name}/></svg>
}

export function Panel({id, title, close, busy = false, children}) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    const el = dialog.current
    el.showModal()
    el.querySelector('input:not([type=checkbox]):not([hidden]),textarea,select')?.focus()
    return () => el.close()
  }, [])
  return <dialog ref={dialog} id={id} aria-label={title} onCancel={e => {
    e.stopPropagation()
    e.preventDefault()
    if (!busy) close()
  }}>
    <div className="heading">
      <h2>{title}</h2>
      <button className="close" aria-label="关闭" disabled={busy} onClick={close}><Icon name="close"/></button>
    </div>
    {children}
  </dialog>
}
