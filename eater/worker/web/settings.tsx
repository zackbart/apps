import { useState } from 'preact/hooks'
import { api, leave, type Account, type Settings } from './api'
import type { SettingsPatch } from './types'
import { dataChanged, Field, Loading, MACROS, Segments, toast, useTask } from './ui'

export function SettingsPage({ settings, account, status }: { settings: Settings | undefined; account: Account; status: { error: string; reload: () => void } }) {
  const [, run] = useTask()
  return (
    <div class="page">
      <header class="page-head"><h1>Settings</h1></header>
      {settings ? <Form settings={settings} /> : <Loading {...status} />}
      <section><h2>Account</h2>
        <p class="quiet">{account.email}</p>
        <div class="actions">
          <a class="secondary" href="/connections" target="_blank" rel="noopener">Connected apps</a>
          <button class="danger" onClick={() => { if (confirm('Sign out of Eater?')) void run(leave) }}>Sign out</button>
        </div>
      </section>
    </div>
  )
}

function Form({ settings }: { settings: Settings }) {
  const [name, setName] = useState(settings.displayName ?? '')
  const [goals, setGoals] = useState(settings.goals)
  const [busy, run] = useTask()
  const save = (patch: SettingsPatch, message: string) => run(async () => { await api.saveSettings(patch); dataChanged(); toast(message) })
  return <>
    <section><h2>Daily goals</h2>
      <p class="quiet">Grams per day. Leave one empty to track it without a goal.</p>
      <form onSubmit={(event) => { event.preventDefault(); void save({ goals }, 'Goals saved') }}>
        <div class="numbers">{MACROS.map((macro) => (
          <Field key={macro.key} label={macro.label} type="number" inputMode="numeric" min={1} max={1000} step={1} value={goals[macro.key] ?? ''}
            onInput={(event) => setGoals({ ...goals, [macro.key]: event.currentTarget.value ? event.currentTarget.valueAsNumber : null })} />
        ))}</div>
        <button class="primary" disabled={busy}>Save goals</button>
      </form>
    </section>
    <section><h2>Weight unit</h2>
      <Segments label="Weight unit" value={settings.weightUnit} options={[['lb', 'Pounds'], ['kg', 'Kilograms']]} onChange={(weightUnit) => save({ weightUnit }, 'Unit saved')} />
    </section>
    <section><h2>You</h2>
      <form onSubmit={(event) => { event.preventDefault(); void save({ displayName: name }, 'Name saved') }}>
        <Field label="Name" autocomplete="name" required maxLength={100} value={name} onInput={(event) => setName(event.currentTarget.value)} />
        <button class="secondary" disabled={busy || !name.trim() || name === settings.displayName}>Save name</button>
      </form>
    </section>
  </>
}
