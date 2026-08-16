const baseURL = (process.env.EATER_BASE_URL ?? 'https://eater.onemany.workers.dev').replace(/\/$/, '')
const idToken = process.env.EATER_ID_TOKEN?.trim()

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function response(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${baseURL}${path}`, init)
}

const healthResponse = await response('/health')
const health = await healthResponse.json() as Record<string, unknown>
check(healthResponse.status === 200, `/health returned ${healthResponse.status}`)
check(health.ok === true && health.service === 'eater' && health.database === 'd1', '/health returned an invalid payload')
check(typeof health.ai === 'string' && health.ai.length > 0, '/health did not report an AI model')

const unauthenticated = await response('/settings')
check(unauthenticated.status === 401, `/settings without auth returned ${unauthenticated.status}`)

const preflight = await response('/health/sync', {
  method: 'OPTIONS',
  headers: {
    origin: 'https://example.com',
    'access-control-request-method': 'POST',
    'access-control-request-headers': 'authorization,content-type,x-timezone',
  },
})
check(preflight.ok, `CORS preflight returned ${preflight.status}`)
check(preflight.headers.get('access-control-allow-methods')?.includes('POST'), 'CORS preflight did not allow POST')

let authenticated = false
if (idToken) {
  const headers = {
    authorization: `Bearer ${idToken}`,
    'x-timezone': 'America/New_York',
  }
  for (const path of ['/profile', '/settings', '/meals?limit=1', '/daily?limit=1', '/budget/today']) {
    const result = await response(path, { headers })
    check(result.ok, `${path} returned ${result.status}`)
  }
  authenticated = true
}

console.log(JSON.stringify({
  ok: true,
  baseURL,
  health: true,
  authBoundary: true,
  cors: true,
  authenticatedReads: authenticated,
}))
