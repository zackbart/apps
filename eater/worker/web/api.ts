import { initializeApp } from '@firebase/app'
import {
  browserPopupRedirectResolver, getRedirectResult, GoogleAuthProvider, indexedDBLocalPersistence, initializeAuth,
  onAuthStateChanged, signInWithRedirect, signOut, type Auth,
} from '@firebase/auth'
import type { DraftResult, DraftView, MealRecord, Nutrition, SavedResult, Settings, ShareFields, ShareRules, Weight } from './types'

export type { MealRecord, DraftView, Nutrition, Settings, ShareFields, ShareRules, Weight }
export type Totals = Nutrition & { date: string; mealCount: number }
export interface Day { date: string; totals: Totals; meals: MealRecord[]; weight: Weight | null }
export interface History { days: Totals[]; weights: Weight[] }
export interface Friend { id: string; displayName: string; rules: ShareRules }
export interface TableEntry {
  id: string; displayName: string; date: string; note: string | null
  meal?: Partial<Nutrition> & { name?: string; photoPath?: string }
  day?: Partial<Nutrition>
}
export type LogResult = SavedResult | DraftResult

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export interface Account { uid: string; email: string }

let auth: Auth | undefined
const devToken = location.hostname === 'localhost' ? localStorage.getItem('eater-dev-token') : null

export async function startAuth(onChange: (account: Account | null) => void): Promise<void> {
  if (devToken) return onChange({ uid: 'dev', email: 'Local development' })
  const config = await fetch('/api/config').then((response) => response.json()) as { apiKey: string; projectId: string }
  auth = initializeAuth(initializeApp({ ...config, authDomain: location.host }), {
    persistence: indexedDBLocalPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  })
  const redirect = getRedirectResult(auth)
  await auth.authStateReady()
  onAuthStateChanged(auth, (user) => onChange(user && { uid: user.uid, email: user.email ?? '' }))
  await redirect
}

export const signIn = () => signInWithRedirect(auth!, new GoogleAuthProvider())
export const leave = () => auth ? signOut(auth) : Promise.resolve()

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const token = devToken ?? await auth?.currentUser?.getIdToken()
  let response: Response
  try {
    response = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Timezone': Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(100_000),
    })
  } catch {
    throw new ApiError('Eater can’t be reached. Check your connection and try again.', 0)
  }
  if (response.ok) return response
  const failure = await response.json().catch(() => null) as { error?: string } | null
  throw new ApiError(failure?.error ?? 'Something went wrong. Try again.', response.status)
}

const call = async <T>(method: string, path: string, body?: unknown) => (await send(method, `/api${path}`, body)).json() as Promise<T>
const segment = encodeURIComponent

export const api = {
  day: () => call<Day>('GET', '/day'),
  history: (days: number) => call<History>('GET', `/history?days=${days}`),
  meals: (limit: number) => call<MealRecord[]>('GET', `/meals?limit=${limit}`),
  log: (meal: { id: string; description: string; imageBase64?: string; mimeType?: string }) => call<LogResult>('POST', '/meals', meal),
  patchMeal: (id: string, patch: Partial<Pick<MealRecord, 'name' | 'mealType' | 'consumedAt' | 'items'>>) => call<MealRecord>('PATCH', `/meals/${segment(id)}`, patch),
  refineMeal: (id: string, instruction: string) => call<MealRecord>('POST', `/meals/${segment(id)}/refine`, { instruction }),
  copyMeal: (id: string) => call<MealRecord>('POST', `/meals/${segment(id)}/copy`),
  deleteMeal: (id: string) => call('DELETE', `/meals/${segment(id)}`),
  resolveDraft: (id: string, answers: Record<string, string>) => call<SavedResult>('POST', `/drafts/${segment(id)}`, { answers }),
  discardDraft: (id: string) => call('DELETE', `/drafts/${segment(id)}`),
  saveWeight: (date: string, value: number, unit: 'lb' | 'kg') => call<Weight>('PUT', `/weights/${date}`, { value, unit }),
  deleteWeight: (date: string) => call('DELETE', `/weights/${date}`),
  settings: () => call<Settings>('GET', '/settings'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('PATCH', '/settings', patch),
  friends: () => call<Friend[]>('GET', '/friends'),
  table: () => call<TableEntry[]>('GET', '/table'),
  createInvite: () => call<{ url: string }>('POST', '/friends/invites'),
  previewInvite: (token: string) => call<{ displayName: string; isOwnInvite: boolean }>('GET', `/friends/invites/${segment(token)}`),
  acceptInvite: (token: string) => call<{ friendId: string }>('POST', `/friends/invites/${segment(token)}/accept`),
  saveRules: (id: string, rules: ShareRules) => call<ShareRules>('PATCH', `/friends/${segment(id)}/rules`, rules),
  removeFriend: (id: string) => call('DELETE', `/friends/${segment(id)}`),
  share: (post: { kind: 'meal' | 'day'; sourceId: string; recipients: string[]; fields: ShareFields; note: string }) => call('POST', '/table/shares', post),
  unshare: (kind: 'meal' | 'day', sourceId: string) => call('DELETE', `/table/shares/${kind}/${segment(sourceId)}`),
  photo: async (path: string) => URL.createObjectURL(await (await send('GET', path)).blob()),
}
