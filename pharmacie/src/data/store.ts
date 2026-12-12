// Store local-first : état persistant (localStorage), mutations atomiques, file de synchronisation.
import { useRef, useSyncExternalStore } from 'react'
import type { AppState, User } from '../domain/types'
import { DomainError } from '../domain/rules'
import { createEmptyState, createSeedState, STATE_VERSION } from './seed'
import { refreshAlerts, syncPending, type Ctx } from './services'

const KEY = 'pharmaflow.state'

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const s = JSON.parse(raw) as AppState
      if (s.version === STATE_VERSION) return s
    }
  } catch { /* état corrompu : on repart sur la démo */ }
  return createSeedState()
}

let state: AppState = load()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { toast('Stockage local plein : exportez une sauvegarde.', 'danger') }
}

export function getState() { return state }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
/** Sélecteur mémoïsé par version d'état : un nouvel objet n'est produit que si l'état change. */
export function useStore<T>(sel: (s: AppState) => T): T {
  const cache = useRef<{ s: AppState; v: T } | null>(null)
  return useSyncExternalStore(subscribe, () => {
    if (cache.current?.s !== state) cache.current = { s: state, v: sel(state) }
    return cache.current.v
  })
}

// ---------- Connectivité ----------
let forcedOffline = false
let online = typeof navigator === 'undefined' ? true : navigator.onLine
const netListeners = new Set<() => void>()
export const isOnline = () => online && !forcedOffline
export function useOnline() {
  return useSyncExternalStore((l) => { netListeners.add(l); return () => netListeners.delete(l) }, isOnline)
}
export function setForcedOffline(v: boolean) { forcedOffline = v; netChanged() }
export const isForcedOffline = () => forcedOffline
function netChanged() {
  netListeners.forEach((l) => l())
  if (isOnline() && state.syncQueue.length && currentUser()) {
    const n = state.syncQueue.length
    act((s, ctx) => syncPending(s, ctx), { silent: true })
    toast(`${n} opération(s) hors ligne synchronisée(s).`, 'success')
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { online = true; netChanged() })
  window.addEventListener('offline', () => { online = false; netChanged() })
}

// ---------- Mutations ----------
export function currentUser(): User | undefined {
  return state.users.find((u) => u.id === state.currentUserId)
}

/** Exécute une mutation métier de façon atomique. Retourne le résultat ou undefined en cas d'erreur. */
export function act<T>(fn: (draft: AppState, ctx: Ctx) => T, opts: { success?: string; silent?: boolean } = {}): T | undefined {
  const actor = currentUser()
  if (!actor) { toast('Session expirée, reconnectez-vous.', 'danger'); return undefined }
  const draft = structuredClone(state)
  const ctx: Ctx = { actor, now: new Date().toISOString(), online: isOnline() }
  try {
    const res = fn(draft, ctx)
    refreshAlerts(draft, ctx)
    state = draft
    persist()
    emit()
    if (opts.success) toast(opts.success, 'success')
    return res
  } catch (e) {
    if (e instanceof DomainError) toast(e.message, 'danger', e.code === 'VALIDATION_ERROR' ? undefined : `${e.code} · réf. ${e.correlationId}`)
    else { console.error(e); toast('Erreur inattendue. Réessayez.', 'danger') }
    return undefined
  }
}

/** Mutations hors services (session, préférences). */
export function setRaw(fn: (s: AppState) => void) {
  const draft = structuredClone(state)
  fn(draft)
  state = draft
  persist()
  emit()
}

export function login(userId: string) {
  setRaw((s) => {
    s.currentUserId = userId
    const u = s.users.find((x) => x.id === userId)!
    s.auditLogs.unshift({ id: 'aud_' + Date.now(), actorId: userId, action: 'auth.sign_in', entityType: 'user', entityId: userId, metadata: { provider: u.authProvider }, createdAt: new Date().toISOString() })
  })
}
/** Enregistre le mot de passe (première connexion ou changement). */
export function setPassword(userId: string, p: { hash: string; salt: string } | null) {
  setRaw((s) => {
    const u = s.users.find((x) => x.id === userId)!
    if (p) { u.passwordHash = p.hash; u.passwordSalt = p.salt } else { delete u.passwordHash; delete u.passwordSalt }
    s.auditLogs.unshift({ id: 'aud_' + Date.now(), actorId: s.currentUserId ?? userId, action: p ? 'auth.password_set' : 'auth.password_reset', entityType: 'user', entityId: userId, metadata: {}, createdAt: new Date().toISOString() })
  })
}
export function logout() { setRaw((s) => { s.currentUserId = null }) }

export function resetDemo() {
  const keepUser = state.currentUserId
  state = createSeedState()
  state.currentUserId = keepUser
  persist()
  emit()
}

export function startRealData(args: { pharmacyName: string; managerName: string; email: string; password: { hash: string; salt: string } }) {
  state = createEmptyState(args)
  const m = state.users[0]
  m.passwordHash = args.password.hash
  m.passwordSalt = args.password.salt
  persist()
  emit()
}

export function replaceState(next: AppState) {
  if (next.version !== STATE_VERSION || !Array.isArray(next.products)) throw new Error('Format de sauvegarde incompatible')
  next.currentUserId = state.currentUserId
  state = next
  persist()
  emit()
}

// ---------- Toasts ----------
export interface Toast { id: number; message: string; tone: 'success' | 'danger' | 'info'; detail?: string }
let toasts: Toast[] = []
const toastListeners = new Set<() => void>()
export function toast(message: string, tone: Toast['tone'] = 'info', detail?: string) {
  const t = { id: Date.now() + Math.random(), message, tone, detail }
  toasts = [...toasts, t]
  toastListeners.forEach((l) => l())
  setTimeout(() => { toasts = toasts.filter((x) => x.id !== t.id); toastListeners.forEach((l) => l()) }, tone === 'danger' ? 6000 : 3500)
}
export function useToasts() {
  return useSyncExternalStore((l) => { toastListeners.add(l); return () => toastListeners.delete(l) }, () => toasts)
}
