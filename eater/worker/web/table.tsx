import { useState } from 'preact/hooks'
import { renderSVG } from 'uqr'
import { api, type Friend, type MealRecord, type Settings, type ShareFields, type ShareRules, type Totals } from './api'
import { dataChanged, dayLabel, Field, Icon, Loading, loadImage, MacroLine, MACROS, Photo, Plate, Segments, Sheet, toast, Toggle, useLoad, useTask, whole } from './ui'

const MEAL_FIELDS = [['name', 'Meal name'], ['photo', 'Photo'], ['calories', 'Calories'], ['macros', 'Macros and fiber']] as const

function summary(rules: ShareRules): string {
  const meals = { all: 'Every meal', manual: 'Meals you choose', never: 'No meals' }[rules.meals]
  return rules.day ? `${meals} and your daily ${rules.macros ? 'totals' : 'calories'}` : meals
}

export function Table({ settings, invite, onInviteDone }: { settings: Settings | undefined; invite: string | null; onInviteDone: () => void }) {
  const { data, ...status } = useLoad(async () => {
    const [friends, entries] = await Promise.all([api.friends(), api.table()])
    return { friends, entries }
  })
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Friend | null>(null)
  if (!data) return <Loading {...status} />
  return (
    <div class="page">
      <header class="page-head"><h1>Table</h1><button class="secondary" onClick={() => setAdding(true)}>Add friend</button></header>
      {data.friends.length === 0
        ? <div class="empty"><p>Invite a friend to share meals. You choose what each person sees.</p></div>
        : <ul class="list">{data.friends.map((friend) => (
          <li key={friend.id}><button class="meal-row" onClick={() => setEditing(friend)}>
            <span class="meal-text"><strong>{friend.displayName}</strong><span class="quiet">They see: {summary(friend.rules).toLowerCase()}</span></span>
          </button></li>
        ))}</ul>}
      {data.friends.length > 0 && data.entries.length === 0 && <div class="empty"><p>Meals your friends share will show up here.</p></div>}
      {data.entries.map(({ id, displayName, date, note, meal, day }) => (
        <article key={id} class="entry">
          <p class="quiet"><strong>{displayName}</strong>, {dayLabel(date)}</p>
          {meal?.photoPath && <Photo path={meal.photoPath} alt={meal.name ?? 'Shared meal'} />}
          <h3>{day ? 'Day so far' : meal?.name}</h3>
          {(day ?? meal)?.calories !== undefined && <p>{whole((day ?? meal)!.calories!)} kcal</p>}
          {(day ?? meal)?.proteinG !== undefined && <MacroLine of={(day ?? meal) as Totals} />}
          {note && <p>{note}</p>}
        </article>
      ))}
      {adding && <AddFriend settings={settings} onClose={() => setAdding(false)} />}
      {editing && <Rules friend={editing} onClose={() => setEditing(null)} />}
      {invite && <AcceptInvite token={invite} onClose={onInviteDone} />}
    </div>
  )
}

function AddFriend({ settings, onClose }: { settings: Settings | undefined; onClose: () => void }) {
  const [name, setName] = useState(settings?.displayName ?? '')
  const [url, setUrl] = useState('')
  const [pasted, setPasted] = useState('')
  const [busy, run] = useTask()
  const token = /([a-f0-9]{48})\/?$/.exec(pasted.trim())?.[1]
  const [accepting, setAccepting] = useState(false)
  if (accepting && token) return <AcceptInvite token={token} onClose={onClose} />
  return (
    <Sheet title="Add friend" onClose={onClose}>
      {url
        ? <>
          <div class="qr" dangerouslySetInnerHTML={{ __html: renderSVG(url, { border: 1 }) }} />
          <p class="quiet">One friend can use this link. It expires in 7 days.</p>
          <button class="primary" onClick={() => run(async () => {
            if (!navigator.share) { await navigator.clipboard.writeText(url); return toast('Invite copied') }
            await navigator.share({ title: 'Join my Table on Eater', url }).catch((error: Error) => { if (error.name !== 'AbortError') throw error })
          })}>Send invite</button>
        </>
        : <form onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            if (name.trim() !== settings?.displayName) { await api.saveSettings({ displayName: name }); dataChanged() }
            setUrl((await api.createInvite()).url)
          })
        }}>
          <Field label="Your name, as friends see it" required maxLength={100} value={name} onInput={(event) => setName(event.currentTarget.value)} />
          <button class="primary" disabled={busy || !name.trim()}>Create invite</button>
        </form>}
      <form class="refine" onSubmit={(event) => { event.preventDefault(); if (token) setAccepting(true); else toast('That isn’t an Eater invite link.') }}>
        <Field label="Have an invite? Paste the link" type="text" inputMode="url" autocapitalize="none" value={pasted} onInput={(event) => setPasted(event.currentTarget.value)} />
        <button class="secondary" disabled={!pasted.trim()}>Continue</button>
      </form>
    </Sheet>
  )
}

function AcceptInvite({ token, onClose }: { token: string; onClose: () => void }) {
  const { data, error } = useLoad(() => api.previewInvite(token), [token])
  const [busy, run] = useTask()
  return (
    <Sheet title="Join Table" onClose={onClose}>
      {error && !data && <p class="notice">{error}</p>}
      {data?.isOwnInvite && <p>This is your own invite. Send it to a friend.</p>}
      {data && !data.isOwnInvite && <>
        <h3 class="meal-title">Join {data.displayName}’s Table</h3>
        <p>You each choose what the other can see. Automatic sharing starts off.</p>
        <button class="primary" disabled={busy} onClick={() => run(async () => { await api.acceptInvite(token); onClose(); dataChanged(); toast(`You and ${data.displayName} are friends`) })}>Accept invite</button>
      </>}
    </Sheet>
  )
}

function Rules({ friend, onClose }: { friend: Friend; onClose: () => void }) {
  const [rules, setRules] = useState(friend.rules)
  const [busy, run] = useTask()
  return (
    <Sheet title={`What ${friend.displayName} sees`} onClose={onClose}>
      <Segments label="Meals" value={rules.meals} onChange={(meals) => setRules({ ...rules, meals })} options={[['all', 'Every meal'], ['manual', 'I’ll choose'], ['never', 'Never']]} />
      <div class="toggles">
        {MEAL_FIELDS.map(([key, label]) => <Toggle key={key} label={label} checked={rules[key]} disabled={rules.meals === 'never' && !(key === 'macros' && rules.day)} onChange={(value) => setRules({ ...rules, [key]: value })} />)}
        <Toggle label={rules.macros ? 'Daily calories and macros' : 'Daily calories'} checked={rules.day} onChange={(day) => setRules({ ...rules, day })} />
      </div>
      <p class="quiet">Changes also apply to earlier posts. Weight is never shared.</p>
      <div class="actions">
        <button class="primary" disabled={busy} onClick={() => run(async () => { await api.saveRules(friend.id, rules); onClose(); dataChanged(); toast('Sharing saved') })}>Save sharing</button>
        <button class="danger" disabled={busy} onClick={() => {
          if (confirm(`Remove ${friend.displayName}? You’ll no longer see each other’s meals.`)) void run(async () => { await api.removeFriend(friend.id); onClose(); dataChanged() })
        }}>Remove friend</button>
      </div>
    </Sheet>
  )
}

export function ShareSheet({ meal, day, onClose }: { meal?: MealRecord; day?: Totals; onClose: () => void }) {
  const friends = useLoad(api.friends)
  const [fields, setFields] = useState<ShareFields>({ name: true, photo: true, calories: !meal, macros: !meal, day: true })
  const [recipients, setRecipients] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [busy, run] = useTask()
  const subject = (meal ?? day)!
  const kind = meal ? 'meal' : 'day'
  const sourceId = meal ? meal.id : day!.date
  const sees = (friend: Friend) => meal
    ? friend.rules.meals !== 'never' && ((fields.name && friend.rules.name) || (fields.photo && friend.rules.photo && !!meal.photoPath)
      || (fields.calories && friend.rules.calories) || (fields.macros && friend.rules.macros))
    : friend.rules.day
  const chosen = (friends.data ?? []).filter((friend) => sees(friend) && recipients.includes(friend.id)).map((friend) => friend.id)
  return (
    <Sheet title={meal ? 'Share this meal' : 'Share your day'} onClose={onClose}>
      <div class="share-preview">
        {fields.macros && <Plate of={subject} small />}
        <span class="meal-text">
          <strong>{meal ? fields.name && meal.name : dayLabel(day!.date)}</strong>
          {fields.calories && <span>{whole(subject.calories)} kcal</span>}
          {fields.macros && <MacroLine of={subject} />}
        </span>
      </div>
      {meal && <div class="toggles">{MEAL_FIELDS.map(([key, label]) => (
        <Toggle key={key} label={label} checked={fields[key] && (key !== 'photo' || !!meal.photoPath)} disabled={key === 'photo' && !meal.photoPath} onChange={(value) => setFields({ ...fields, [key]: value })} />
      ))}</div>}
      <Field label="Note" maxLength={500} value={note} onInput={(event) => setNote(event.currentTarget.value)} />
      {(friends.data ?? []).length > 0 && <div class="toggles">{friends.data!.map((friend) => (
        <Toggle key={friend.id} label={sees(friend) ? friend.displayName : `${friend.displayName} (your sharing rules hide this)`} disabled={!sees(friend)}
          checked={chosen.includes(friend.id)}
          onChange={(on) => setRecipients(on ? [...recipients, friend.id] : recipients.filter((id) => id !== friend.id))} />
      ))}</div>}
      <div class="actions">
        {(friends.data ?? []).length > 0 && <button class="primary" disabled={busy || chosen.length === 0} onClick={() => run(async () => {
          await api.share({ kind, sourceId, recipients: chosen, fields, note })
          toast('Posted to Table')
          onClose()
        })}>Post to Table</button>}
        <button class="secondary" disabled={busy} onClick={() => run(async () => shareImage(subject, {
          title: meal ? (fields.name ? meal.name : '') : dayLabel(day!.date), calories: fields.calories, macros: fields.macros, note,
          photoPath: meal && fields.photo ? meal.photoPath : null,
        }))}><Icon name="share" /> Send or save image</button>
        {(friends.data ?? []).length > 0 && <button class="danger" disabled={busy} onClick={() => {
          if (confirm(`Stop sharing this ${kind}? It leaves everyone’s Table.`)) void run(async () => { await api.unshare(kind, sourceId); toast('No longer shared'); onClose() })
        }}>Stop sharing on Table</button>}
      </div>
    </Sheet>
  )
}

async function shareImage(subject: MealRecord | Totals, options: { title: string; calories: boolean; macros: boolean; note: string; photoPath: string | null }) {
  const canvas = document.createElement('canvas')
  canvas.width = 1080
  canvas.height = 1080
  const draw = canvas.getContext('2d')!
  const color = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`)
  const write = (text: string, y: number, size: number, weight = 700) => {
    draw.font = `${weight} ${size}px ui-rounded, "SF Pro Rounded", system-ui`
    draw.fillText(text, 540, y, 940)
  }
  draw.fillStyle = color('cream')
  draw.fillRect(0, 0, 1080, 1080)
  draw.fillStyle = color('sheet')
  draw.beginPath()
  draw.arc(540, 390, 290, 0, Math.PI * 2)
  draw.fill()
  if (options.photoPath) {
    const url = await api.photo(options.photoPath)
    const photo = await loadImage(url).finally(() => URL.revokeObjectURL(url))
    const side = Math.min(photo.naturalWidth, photo.naturalHeight)
    draw.save()
    draw.beginPath()
    draw.arc(540, 390, 228, 0, Math.PI * 2)
    draw.clip()
    draw.drawImage(photo, (photo.naturalWidth - side) / 2, (photo.naturalHeight - side) / 2, side, side, 312, 162, 456, 456)
    draw.restore()
  }
  draw.lineWidth = 44
  draw.strokeStyle = color('fill')
  draw.beginPath()
  draw.arc(540, 390, 250, 0, Math.PI * 2)
  draw.stroke()
  const total = !options.macros ? 0 : MACROS.reduce((sum, macro) => sum + subject[macro.key] * macro.kcal, 0)
  let angle = -Math.PI / 2
  for (const macro of MACROS.slice(0, 3)) {
    const sweep = total ? subject[macro.key] * macro.kcal / total * Math.PI * 2 : 0
    draw.strokeStyle = color(macro.key)
    draw.beginPath()
    draw.arc(540, 390, 250, angle, angle + sweep)
    draw.stroke()
    angle += sweep
  }
  draw.fillStyle = color('ink')
  draw.textAlign = 'center'
  const calories = options.calories ? `${whole(subject.calories)} kcal` : ''
  if (options.calories && !options.photoPath) { write(whole(subject.calories), 410, 130, 800); write('kcal', 470, 44, 600) }
  draw.font = '700 60px ui-rounded, "SF Pro Rounded", system-ui'
  const lines = ['']
  for (const word of options.title.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`.trim()
    if (lines.length < 2 && lines[0] && draw.measureText(longer).width > 940) lines.push(word)
    else lines[lines.length - 1] = longer
  }
  lines.forEach((line, index) => write(line, 780 + index * 70, 60))
  if (options.photoPath) write(calories, 1030, 48, 700)
  if (options.macros) write(MACROS.map((macro) => `${macro.label} ${whole(subject[macro.key])}g`).join('   '), 920, 38, 600)
  if (options.note) write(options.note, 975, 38, 500)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  const file = new File([blob!], 'eater.png', { type: 'image/png' })
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch((error: Error) => { if (error.name !== 'AbortError') throw error })
    return
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  link.click()
  URL.revokeObjectURL(link.href)
}
