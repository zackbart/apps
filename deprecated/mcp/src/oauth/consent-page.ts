/**
 * The OAuth consent page, served by the MCP service itself.
 *
 * This used to be a TanStack Start / React route in the separate `web/`
 * service. Now that iOS is the only app front-end, the only remaining job of
 * `web/` was hosting this single page — so it lives here, *same-origin* with
 * the OAuth endpoints it talks to (`/oauth/auth-request/:id`, `/oauth/approve`,
 * `/oauth/deny`). That collapses the old cross-origin web→mcp hop (and the
 * whole Vite/React toolchain) into one Express route.
 *
 * The page is a single self-contained HTML document: Firebase is loaded from
 * the gstatic ESM CDN, and all OAuth calls use relative URLs. Styling is inline
 * and on-brand with DESIGN-GUIDELINES.md (Nunito, warm cream gradient, forest
 * green primary) — no build step, no shared component library.
 */

/** Public Firebase Web SDK config — these are not secrets (they ship to the browser). */
export type FirebaseWebConfig = {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
}

/** Resolve the Firebase web config from env, defaulting domain/projectId from FIREBASE_PROJECT_ID. */
export function firebaseWebConfigFromEnv(): FirebaseWebConfig {
  const projectId =
    process.env['FIREBASE_WEB_PROJECT_ID'] ?? process.env['FIREBASE_PROJECT_ID'] ?? 'eater-748cb'
  return {
    apiKey: process.env['FIREBASE_WEB_API_KEY'] ?? '',
    authDomain: process.env['FIREBASE_WEB_AUTH_DOMAIN'] ?? `${projectId}.firebaseapp.com`,
    projectId,
    appId: process.env['FIREBASE_WEB_APP_ID'] ?? '',
  }
}

// Pinned to match the web SDK version the old consent page resolved/ran with
// (firebase 12.11.0). gstatic serves exact versions, so this must be a real
// published release — verify the page loads on the deployed MCP origin.
const FIREBASE_CDN = 'https://www.gstatic.com/firebasejs/12.11.0'

export function renderConsentPage(config: FirebaseWebConfig): string {
  // Safe to inline as JSON — these are public config strings, not user input.
  const configJson = JSON.stringify(config)

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>Connect Eater</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
<style>
  :root {
    --primary: #2d6b3f;
    --primary-hover: #25592f;
    --card: #fffdf9;
    --foreground: #2c2720;
    --muted: #ece5d8;
    --muted-fg: #706a5e;
    --border: #ddd5c8;
    --destructive: #c75a3a;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0;
    font-family: 'Nunito', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    color: var(--foreground);
    background: linear-gradient(145deg, #f5f0e8, #dfeede) fixed;
    -webkit-font-smoothing: antialiased;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    min-height: 100%;
  }
  .wrap { width: 100%; max-width: 28rem; padding: 2.5rem 1rem; }
  .brand { text-align: center; font-weight: 800; color: var(--primary); font-size: 1.25rem; margin-bottom: 1rem; }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 1rem;
    box-shadow: 0 1px 3px rgba(44, 39, 32, 0.06), 0 8px 24px rgba(44, 39, 32, 0.05);
    overflow: hidden;
  }
  .card-header { padding: 1.25rem 1.25rem 0; }
  .card-title { margin: 0; font-size: 1rem; font-weight: 700; }
  .card-body { padding: 1.25rem; display: flex; flex-direction: column; gap: 1rem; }
  p { margin: 0; font-size: 0.875rem; line-height: 1.5; color: var(--muted-fg); }
  p .strong { font-weight: 700; color: var(--foreground); }
  ul.scopes {
    margin: 0; list-style: none; padding: 0.5rem 0.75rem;
    background: rgba(236, 229, 216, 0.5);
    border: 1px solid var(--border); border-radius: 0.625rem;
    display: flex; flex-direction: column; gap: 0.25rem;
    font-size: 0.875rem; color: var(--foreground);
  }
  ul.scopes li { display: flex; gap: 0.5rem; align-items: flex-start; }
  ul.scopes li::before { content: '•'; color: var(--primary); font-weight: 700; }
  .hint { font-size: 0.75rem; }
  .signed-in { font-size: 0.75rem; }
  .row { display: flex; gap: 0.5rem; }
  button {
    font-family: inherit; font-weight: 600; font-size: 0.875rem;
    border-radius: 0.625rem; padding: 0.625rem 1rem; cursor: pointer;
    border: 1px solid transparent; transition: background 0.15s, opacity 0.15s;
  }
  button:disabled { opacity: 0.6; cursor: default; }
  .btn-primary { background: var(--primary); color: #fff; width: 100%; }
  .btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
  .btn-outline { background: transparent; color: var(--foreground); border-color: var(--border); }
  .btn-outline:hover:not(:disabled) { background: var(--muted); }
  .flex-1 { flex: 1; }
  .error {
    border: 1px solid rgba(199, 90, 58, 0.25); background: rgba(199, 90, 58, 0.1);
    color: var(--destructive); border-radius: 0.625rem; padding: 0.5rem 0.75rem; font-size: 0.875rem;
  }
  .spinner {
    width: 1.25rem; height: 1.25rem; margin: 0.5rem auto; display: block;
    border: 2px solid var(--muted); border-top-color: var(--primary); border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }
  .center { display: flex; justify-content: center; padding: 0.75rem 0; }
  [hidden] { display: none !important; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
  <div class="wrap">
    <div class="brand">🥗 Eater</div>
    <div class="card">
      <div class="card-header">
        <h1 class="card-title" id="title">Connect Eater</h1>
      </div>
      <div class="card-body">
        <div class="error" id="error" hidden></div>

        <div class="center" id="loading"><span class="spinner"></span></div>

        <div id="content" hidden>
          <p style="margin-bottom: 1rem;">
            <span class="strong" id="client-name-inline">A Claude app</span> wants to access your Eater data:
          </p>
          <ul class="scopes" id="scopes" style="margin-bottom: 1rem;"></ul>
          <p class="hint" id="redirect-hint" hidden style="margin-bottom: 1rem;">
            After approval you'll be sent to <span class="strong" id="redirect-host"></span>.
            Make sure this is a domain you trust.
          </p>

          <div id="signin-block" hidden>
            <p style="margin-bottom: 0.75rem;">Sign in with the Eater account whose data you want to share.</p>
            <button class="btn-primary" id="signin-btn">Sign in with Google</button>
          </div>

          <div id="decide-block" hidden>
            <p class="signed-in" style="margin-bottom: 0.75rem;">
              Signed in as <span class="strong" id="user-email"></span>
            </p>
            <div class="row">
              <button class="btn-outline flex-1" id="deny-btn">Deny</button>
              <button class="btn-primary flex-1" id="allow-btn">Allow</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <script type="module">
    import { initializeApp } from '${FIREBASE_CDN}/firebase-app.js'
    import {
      getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged,
    } from '${FIREBASE_CDN}/firebase-auth.js'

    const firebaseConfig = ${configJson}
    initializeApp(firebaseConfig)
    const auth = getAuth()

    const params = new URLSearchParams(location.search)
    const req = params.get('req')
    const clientNameParam = params.get('client_name')

    const $ = (id) => document.getElementById(id)
    let info = null
    let user = null
    let submitting = false

    function showError(msg) {
      const el = $('error')
      el.textContent = msg
      el.hidden = !msg
    }

    function scopeLabel(scope) {
      if (scope === 'read') return 'Read your meals, calories, macros, and goals'
      if (scope === 'write') return 'Create and manage your planned workouts'
      return scope
    }

    // new URL().host normalises IDNs to Punycode, so claude.<cyrillic> renders
    // as claude.xn--... — lets the user spot a homograph spoof.
    function safeRedirectHost(uri) {
      if (!uri) return null
      try { return new URL(uri).host } catch { return null }
    }

    function render() {
      const clientName = (info && info.clientName) || clientNameParam || 'a Claude app'
      $('title').textContent = 'Connect Eater to ' + clientName
      $('client-name-inline').textContent = clientName

      if (!info) return
      $('loading').hidden = true
      $('content').hidden = false

      const scopesEl = $('scopes')
      scopesEl.innerHTML = ''
      for (const s of info.scopes) {
        const li = document.createElement('li')
        const span = document.createElement('span')
        span.textContent = scopeLabel(s)
        li.appendChild(span)
        scopesEl.appendChild(li)
      }

      const host = safeRedirectHost(info.redirectUri)
      if (host) {
        $('redirect-host').textContent = host
        $('redirect-hint').hidden = false
      }

      $('signin-block').hidden = !!user
      $('decide-block').hidden = !user
      if (user) $('user-email').textContent = user.email || ''
    }

    onAuthStateChanged(auth, (u) => { user = u; render() })

    async function loadRequest() {
      if (!req) {
        showError('Missing authorization request id.')
        $('loading').hidden = true
        return
      }
      try {
        const res = await fetch('/oauth/auth-request/' + encodeURIComponent(req))
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(
            body && body.error === 'invalid_or_expired_request'
              ? 'This authorization request has expired or is invalid. Start again from Claude.'
              : 'Could not load request (' + res.status + ')',
          )
        }
        info = await res.json()
        render()
      } catch (err) {
        showError(err instanceof Error ? err.message : 'Failed to load request')
        $('loading').hidden = true
      }
    }

    $('signin-btn').addEventListener('click', async () => {
      try {
        await signInWithPopup(auth, new GoogleAuthProvider())
      } catch (err) {
        showError(err instanceof Error ? err.message : 'Sign-in failed')
      }
    })

    async function decide(action) {
      if (!req || submitting) return
      submitting = true
      showError('')
      $('allow-btn').disabled = true
      $('deny-btn').disabled = true
      try {
        const idToken = action === 'allow' ? await auth.currentUser?.getIdToken() : null
        const res = await fetch('/oauth/' + (action === 'allow' ? 'approve' : 'deny'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ req, ...(idToken ? { idToken } : {}) }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(body.error_description || body.error || 'Request failed (' + res.status + ')')
        }
        const body = await res.json()
        location.href = body.redirectUrl
      } catch (err) {
        submitting = false
        $('allow-btn').disabled = false
        $('deny-btn').disabled = false
        showError(err instanceof Error ? err.message : 'Something went wrong')
      }
    }

    $('allow-btn').addEventListener('click', () => decide('allow'))
    $('deny-btn').addEventListener('click', () => decide('deny'))

    loadRequest()
  </script>
</body>
</html>`
}
