// Store local-first : état persistant (localStorage), mutations atomiques, file de synchronisation.
import { useRef, useSyncExternalStore } from 'react'
import { current, isDraft, produce, setAutoFreeze } from 'immer'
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

// L'état n'est jamais gelé : les mutations passent par act()/setRaw() (immer, partage structurel).
setAutoFreeze(false)

/** Appelé après chaque mutation locale (prev → next) : sert à l'envoi en ligne. */
type SyncHook = (prev: AppState, next: AppState) => void
let syncHook: SyncHook | null = null
export function setSyncHook(h: SyncHook | null) { syncHook = h }

function commit(next: AppState, upload = true) {
  const prev = state
  if (prev === next) return
  state = next
  persist()
  emit()
  if (upload && syncHook) { try { syncHook(prev, next) } catch (e) { console.error('sync', e) } }
}

/** Données reçues d'un autre appareil : appliquées sans être renvoyées. */
export function applyRemote(fn: (s: AppState) => AppState) { commit(fn(state), false) }

/** Les objets renvoyés par une mutation ne doivent pas rester des brouillons immer. */
function detach<T>(x: T): T {
  if (isDraft(x)) return current(x as never) as T
  if (Array.isArray(x)) return x.map(detach) as T
  if (x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
    const o: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(x)) o[k] = detach(v)
    return o as T
  }
  return x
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
  const ctx: Ctx = { actor, now: new Date().toISOString(), online: isOnline() }
  try {
    let res!: T
    // produce : brouillon copié à la demande ; si fn lève une erreur, rien n'est écrit.
    const next = produce(state, (d) => {
      res = detach(fn(d as AppState, ctx))
      refreshAlerts(d as AppState, ctx)
    })
    commit(next)
    if (opts.success) toast(opts.success, 'success')
    // Succès d'une mutation sans valeur de retour : on renvoie true (undefined signifie « échec »).
    return res === undefined ? (true as T) : res
  } catch (e) {
    if (e instanceof DomainError) toast(e.message, 'danger', e.code === 'VALIDATION_ERROR' ? undefined : `${e.code} · réf. ${e.correlationId}`)
    else { console.error(e); toast('Erreur inattendue. Réessayez.', 'danger') }
    return undefined
  }
}

/** Mutations hors services (session, préférences). */
export function setRaw(fn: (s: AppState) => void) {
  commit(produce(state, (d) => { fn(d as AppState) }))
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

export const isCloud = () => !!state.cloud?.connected

export function resetDemo() {
  if (isCloud()) throw new Error('Synchronisation active : réinitialisation impossible.')
  const keepUser = state.currentUserId
  state = createSeedState()
  state.currentUserId = keepUser
  persist()
  emit()
}

export function startRealData(args: { pharmacyName: string; managerName: string; email: string; password: { hash: string; salt: string } }) {
  if (isCloud()) throw new Error('Synchronisation active : impossible de repartir à vide.')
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
  next.cloud = state.cloud
  // Synchronisation active : la sauvegarde restaurée est renvoyée en ligne.
  commit(next)
}

/** Remplace tout l'état local (téléchargement initial depuis le serveur). */
export function setWholeState(next: AppState) { commit(next, false) }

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
