import type { ComponentChildren, JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, type Nutrition } from './api'

const PATHS = {
  today: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-4.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z',
  meals: 'M7 3v7m-3-7v4a3 3 0 0 0 6 0V3M7 10v11m10-7V3c-2.5 1-4 3.5-4 7v4h4Zm0 0v7',
  weight: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 7a5.5 5.5 0 0 1 10 0h-4l-1-2.5',
  table: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6.5 9a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6M18 14a6.5 6.5 0 0 1 3.5 6',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm-6 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10H3V9a1 1 0 0 1 1-1Zm8 8.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
  send: 'M12 20V5m0 0-6 6m6-6 6 6',
  share: 'M12 15V3m0 0L8 7m4-4 4 4M7 11H5v10h14V11h-2',
  close: 'm6 6 12 12M18 6 6 18',
  again: 'M20 5v5h-5M4 19v-5h5M5.5 9A7.5 7.5 0 0 1 19 8l1 2M18.5 15A7.5 7.5 0 0 1 5 16l-1-2',
}
export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  return <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
}

export const whole = (value: number) => Math.round(value).toLocaleString()

export const MACROS = [
  { key: 'proteinG', label: 'Protein', kcal: 4 },
  { key: 'carbsG', label: 'Carbs', kcal: 4 },
  { key: 'fatG', label: 'Fat', kcal: 9 },
  { key: 'fiberG', label: 'Fiber', kcal: 0 },
] as const

export function Plate({ of, children, small }: { of: Nutrition; children?: ComponentChildren; small?: boolean }) {
  const total = MACROS.reduce((sum, macro) => sum + of[macro.key] * macro.kcal, 0)
  let start = 0
  const gap = small ? 0 : 1.2
  return (
    <div class={small ? 'plate small' : 'plate'}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle class="rim" cx="50" cy="50" r="44" pathLength="100" />
        {total > 0 && MACROS.slice(0, 3).map((macro) => {
          const share = of[macro.key] * macro.kcal / total * 100
          const offset = start
          start += share
          return share > gap && <circle key={macro.key} class={`rim ${macro.key}`} cx="50" cy="50" r="44" pathLength="100"
            stroke-dasharray={`${share - gap} ${100 - share + gap}`} stroke-dashoffset={-offset} />
        })}
      </svg>
      {children && <div class="well">{children}</div>}
    </div>
  )
}

export function MacroLine({ of }: { of: Nutrition }) {
  return (
    <span class="macro-line">
      {MACROS.map((macro) => <span key={macro.key}><i class={macro.key} />{macro.label} {whole(of[macro.key])}g</span>)}
    </span>
  )
}

let pressed: HTMLElement | null = null
addEventListener('pointerdown', (event) => {
  pressed = event.target instanceof Element ? event.target.closest<HTMLElement>('button, a, [tabindex]') : null
}, true)

export function Sheet({ title, onClose, children, action }: { title: string; onClose: () => void; children: ComponentChildren; action?: ComponentChildren }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const active = document.activeElement
    const opener = active instanceof HTMLElement && active !== document.body && !(active instanceof HTMLDialogElement) ? active : pressed
    dialog.current?.showModal()
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus() }
  }, [])
  const reopenIfKept = () => requestAnimationFrame(() => {
    const node = dialog.current
    if (node?.isConnected && !node.open) node.showModal()
  })
  return (
    <dialog ref={dialog} class="sheet" aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClose={() => { onClose(); reopenIfKept() }}
      onClick={(event) => { if (event.target === dialog.current) onClose() }}>
      <header>
        <button class="icon-button close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        <h2>{title}</h2>
        {action ?? <span class="icon-button" />}
      </header>
      <div class="sheet-body">{children}</div>
    </dialog>
  )
}

let announce: (message: string) => void = () => {}
export const toast = (message: string) => announce(message)

export function Toaster() {
  const [message, setMessage] = useState('')
  useEffect(() => { announce = setMessage }, [])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 4500)
    return () => clearTimeout(timer)
  }, [message])
  const node = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!message) return
    const shown = node.current
    shown?.showPopover()
    return () => shown?.hidePopover()
  }, [message])
  return <div ref={node} class="toast" role="status" popover="manual">{message}</div>
}

export function useTask(): [boolean, (work: () => Promise<unknown>) => Promise<void>] {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  return [busy, async (work) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await work()
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Something went wrong. Try again.')
    } finally {
      running.current = false
      setBusy(false)
    }
  }]
}

let dataVersion = 0
const listeners = new Set<(version: number) => void>()
export function dataChanged() {
  dataVersion += 1
  for (const listener of listeners) listener(dataVersion)
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []): { data: T | undefined; error: string; reload: () => void } {
  const [version, setVersion] = useState(dataVersion)
  const [state, setState] = useState<{ data: T | undefined; error: string; key: string }>({ data: undefined, error: '', key: '' })
  const key = JSON.stringify(deps)
  useEffect(() => {
    listeners.add(setVersion)
    return () => { listeners.delete(setVersion) }
  }, [])
  useEffect(() => {
    let current = true
    load().then(
      (data) => { if (current) setState({ data, error: '', key }) },
      (error: Error) => { if (current) setState((previous) => ({ data: previous.key === key ? previous.data : undefined, error: error.message, key })) },
    )
    return () => { current = false }
  }, [version, key])
  return { data: state.data, error: state.error, reload: dataChanged }
}

export function Loading({ error, reload }: { error: string; reload: () => void }) {
  return error
    ? <div class="empty"><p>{error}</p><button class="secondary" onClick={reload}>Try again</button></div>
    : <div class="empty"><span class="spinner" role="status" aria-label="Loading" /></div>
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

export function Photo({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let made = ''
    let current = true
    api.photo(path).then((value) => {
      made = value
      if (current) setUrl(value)
      else URL.revokeObjectURL(value)
    }, () => {})
    return () => { current = false; URL.revokeObjectURL(made) }
  }, [path])
  return url ? <img class="photo" src={url} alt={alt} /> : <div class="photo" />
}

export function Segments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (value: T) => void
}) {
  return (
    <div class="segments" role="radiogroup" aria-label={label}>
      {options.map(([option, text]) => (
        <label key={option}><input type="radio" name={label} checked={option === value} onChange={() => onChange(option)} /><span>{text}</span></label>
      ))}
    </div>
  )
}

export function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <label class="toggle"><span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.currentTarget.checked)} />
    </label>
  )
}

export function Field({ label, ...input }: { label: string } & JSX.IntrinsicElements['input']) {
  return <label class="field"><span>{label}</span><input {...input} /></label>
}

export function localDate(at = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

export function dayLabel(date: string): string {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (date === localDate()) return 'Today'
  if (date === localDate(yesterday)) return 'Yesterday'
  const at = new Date(`${date}T12:00:00`)
  return at.toLocaleDateString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  })
}

export const clock = (instant: string) => new Date(instant).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
