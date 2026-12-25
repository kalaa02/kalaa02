// Synchronisation en ligne (Firebase, offre gratuite Spark).
//
// Principe :
// - chaque objet (produit, vente, mouvement de stock…) est un document Firestore
//   « pharmacies/main/<collection>/<id> », horodaté par le serveur (_u) ;
// - après chaque mutation locale, seuls les objets modifiés sont envoyés (comparaison
//   par identité grâce au partage structurel d'immer) ;
// - chaque appareil écoute les documents plus récents que sa dernière réception :
//   un téléphone ne relit pas toute la base à chaque ouverture (quota de lectures) ;
// - les soldes de stock ne sont PAS envoyés : ils sont recalculés à partir des mouvements,
//   ce qui évite qu'une vente faite au même moment sur un autre téléphone soit écrasée ;
// - Firestore garde une copie hors ligne et envoie les écritures au retour du réseau.
import { initializeApp, type FirebaseApp } from 'firebase/app'
import { produce } from 'immer'
import {
  connectAuthEmulator, createUserWithEmailAndPassword, deleteUser, getAdditionalUserInfo, getAuth, GoogleAuthProvider, signInWithCredential, signInWithEmailAndPassword, signInWithPopup, signOut, type Auth, type UserCredential,
} from 'firebase/auth'
import {
  Timestamp, collection, connectFirestoreEmulator, doc, getDoc, getDocs, initializeFirestore, onSnapshot, persistentLocalCache,
  persistentMultipleTabManager, query, serverTimestamp, where, writeBatch, type Firestore, type Unsubscribe,
} from 'firebase/firestore'
import type { AppState, StockBalance, User } from '../domain/types'
import { refreshAlerts } from './services'
import { applyRemote, getState, setSyncHook, setWholeState, toast } from './store'
import { createBlankState } from './seed'
import { firebaseConfig } from './firebaseConfig'

const PHARMACY = 'pharmacies/main'
/** Collections partagées entre appareils (les soldes sont recalculés, pas envoyés). */
export const SYNCED = [
  'settings', 'users', 'categories', 'locations', 'suppliers', 'products', 'lots', 'movements', 'sales', 'customerReturns',
  'invoices', 'expenses', 'cashClosures', 'inventories', 'notifications', 'attendance', 'priceHistory', 'auditLogs',
] as const
type Col = (typeof SYNCED)[number]
const SORTED: Partial<Record<Col, string>> = {
  movements: 'createdAt', sales: 'createdAt', auditLogs: 'createdAt', notifications: 'createdAt', attendance: 'checkInAt',
  priceHistory: 'changedAt', customerReturns: 'createdAt', invoices: 'createdAt', expenses: 'createdAt',
}
/** Alertes recalculées sur chaque appareil : inutile de les partager. */
const LOCAL_ALERTS = new Set(['out_of_stock', 'low_stock', 'expiry', 'expired', 'debt'])

type Doc = { id: string } & Record<string, unknown>
const items = (s: AppState, c: Col): Doc[] => (c === 'settings' ? [{ id: 'app', ...s.settings }] : (s[c] as unknown as Doc[]))
const shareable = (c: Col, x: Doc) => !(c === 'notifications' && LOCAL_ALERTS.has(String(x.type)))
function toRemote(c: Col, x: Doc): Record<string, unknown> {
  const o: Record<string, unknown> = { ...x, _u: serverTimestamp() }
  if (c === 'users') { delete o.passwordHash; delete o.passwordSalt } // les mots de passe sont gérés par Firebase
  return o
}

// ---------- Initialisation ----------
let app: FirebaseApp | undefined, auth: Auth | undefined, db: Firestore | undefined
const emulatorWanted = () => typeof localStorage !== 'undefined' && localStorage.getItem('pharmaflow.emulator') === '1'

function init() {
  if (app) return { auth: auth!, db: db! }
  app = initializeApp(firebaseConfig)
  auth = getAuth(app)
  db = initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })
  if (emulatorWanted()) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
    connectFirestoreEmulator(db, '127.0.0.1', 8080)
  }
  return { auth, db }
}

// ---------- État de la synchronisation (affichage) ----------
export interface SyncStatus { pending: number; lastError?: string; listening: boolean }
let status: SyncStatus = { pending: 0, listening: false }
const statusListeners = new Set<() => void>()
const setStatus = (p: Partial<SyncStatus>) => { status = { ...status, ...p }; statusListeners.forEach((l) => l()) }
export const getSyncStatus = () => status
export const subscribeSyncStatus = (l: () => void) => { statusListeners.add(l); return () => { statusListeners.delete(l) } }

// ---------- Envoi ----------
interface Op { c: Col; id: string; data: Record<string, unknown> }

export function diff(prev: AppState, next: AppState): Op[] {
  const ops: Op[] = []
  for (const c of SYNCED) {
    if (c === 'settings' ? prev.settings === next.settings : prev[c] === next[c]) continue
    const before = new Map(items(prev, c).map((x) => [x.id, x]))
    for (const x of items(next, c)) {
      if (c === 'settings' ? prev.settings === next.settings : before.get(x.id) === x) continue
      if (shareable(c, x)) ops.push({ c, id: x.id, data: toRemote(c, x) })
    }
  }
  return ops
}

/** Membres autorisés (règles de sécurité) : reflet des comptes, écrit par le Responsable. */
function memberOps(prev: AppState | null, next: AppState) {
  const before = new Map((prev?.users ?? []).map((u) => [u.id, u]))
  return next.users.filter((u) => before.get(u.id) !== u).map((u) => ({ email: u.email.toLowerCase(), data: { role: u.role, active: u.active, userId: u.id, displayName: u.displayName } }))
}

async function commitOps(ops: Op[], members: ReturnType<typeof memberOps>) {
  const { db } = init()
  // Les membres d'abord, dans leur propre lot : seul un Responsable a le droit de les écrire.
  if (members.length) {
    const b = writeBatch(db)
    for (const m of members) b.set(doc(db, `${PHARMACY}/members/${m.email}`), m.data)
    await b.commit()
  }
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db)
    for (const o of ops.slice(i, i + 400)) b.set(doc(db, `${PHARMACY}/${o.c}/${o.id}`), o.data)
    await b.commit()
  }
}

function upload(prev: AppState, next: AppState) {
  if (!next.cloud?.connected) return
  const ops = diff(prev, next)
  const me = next.users.find((u) => u.id === next.currentUserId)
  const members = me?.role === 'manager' ? memberOps(prev, next) : []
  if (!ops.length && !members.length) return
  setStatus({ pending: status.pending + 1 })
  // Hors ligne, la promesse attend le retour du réseau (les écritures sont gardées par Firestore).
  commitOps(ops, members)
    .then(() => setStatus({ pending: Math.max(0, status.pending - 1), lastError: undefined }))
    .catch((e) => {
      console.error('sync upload', e)
      setStatus({ pending: Math.max(0, status.pending - 1), lastError: String(e?.code ?? e) })
      if (e?.code === 'permission-denied') toast('Envoi refusé : ce compte n’a pas (ou plus) accès à la pharmacie en ligne.', 'danger')
    })
}

// ---------- Réception ----------
const tsMs = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : 0)

function rebuildBalances(s: AppState): StockBalance[] {
  const m = new Map<string, StockBalance>()
  for (let i = s.movements.length - 1; i >= 0; i--) {
    const mv = s.movements[i]
    const k = `${mv.lotId}|${mv.locationId}`
    const b = m.get(k) ?? { lotId: mv.lotId, locationId: mv.locationId, productId: mv.productId, quantityBase: 0 }
    b.quantityBase += mv.quantityDeltaBase
    m.set(k, b)
  }
  return [...m.values()]
}

function merge(s: AppState, c: Col, docs: Doc[], maxU: number): AppState {
  const next = { ...s, cloud: { ...s.cloud!, since: { ...s.cloud!.since, [c]: Math.max(s.cloud!.since[c] ?? 0, maxU) }, lastRemoteAt: new Date().toISOString() } }
  if (c === 'settings') { const d = docs.find((x) => x.id === 'app'); if (d) { const { id: _id, ...rest } = d; void _id; next.settings = { ...s.settings, ...(rest as unknown as AppState['settings']) } } return next }
  const arr = [...(s[c] as unknown as Doc[])]
  const index = new Map(arr.map((x, i) => [x.id, i]))
  for (const d of docs) {
    const i = index.get(d.id)
    let v: Doc = d
    if (c === 'users' && i !== undefined) { const old = arr[i] as unknown as User; v = { ...d, passwordHash: old.passwordHash, passwordSalt: old.passwordSalt } }
    if (i !== undefined) arr[i] = v
    else { index.set(d.id, arr.length); arr.push(v) }
  }
  const key = SORTED[c]
  if (key) arr.sort((a, b) => String(b[key] ?? '').localeCompare(String(a[key] ?? '')))
  ;(next as unknown as Record<string, unknown>)[c] = arr
  if (c === 'movements') next.balances = rebuildBalances(next)
  if (c === 'sales') {
    const max = next.sales.reduce((a, x) => Math.max(a, Number(x.number.match(/(\d+)$/)?.[1] ?? 0)), 0)
    next.counters = { ...next.counters, sale: Math.max(next.counters.sale, max) }
  }
  return next
}

let unsubs: Unsubscribe[] = []
export function stopListening() { unsubs.forEach((u) => u()); unsubs = []; setStatus({ listening: false }) }

/** Écoute les changements des autres appareils. onFirst : chaque collection a reçu sa première réponse du serveur. */
export function startListening(onFirst?: () => void) {
  const { db } = init()
  stopListening()
  const since = getState().cloud?.since ?? {}
  let waiting = SYNCED.length
  for (const c of SYNCED) {
    let first = true
    const q = query(collection(db, `${PHARMACY}/${c}`), where('_u', '>', Timestamp.fromMillis(since[c] ?? 0)))
    unsubs.push(onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      if (first && !snap.metadata.fromCache) { first = false; if (--waiting === 0) onFirst?.() }
      const docs: Doc[] = []; let maxU = 0
      for (const ch of snap.docChanges()) {
        if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) continue
        const data = ch.doc.data()
        const u = tsMs(data._u)
        if (!u) continue
        maxU = Math.max(maxU, u)
        delete data._u
        if (shareable(c, data as Doc)) docs.push({ ...(data as Doc), id: ch.doc.id })
      }
      if (!docs.length) return
      applyRemote((s) => {
        let next = merge(s, c, docs, maxU)
        if (c !== 'auditLogs' && c !== 'attendance') {
          const me = next.users.find((u) => u.id === next.currentUserId) ?? next.users[0]
          if (me) next = produce(next, (d) => { refreshAlerts(d as AppState, { actor: me, now: new Date().toISOString(), online: true }) })
        }
        return next
      })
    }, (e) => {
      console.error('sync listen', c, e)
      setStatus({ lastError: String((e as { code?: string }).code ?? e) })
      if (first) { first = false; if (--waiting === 0) onFirst?.() }
    }))
  }
  setStatus({ listening: true })
}

// ---------- Comptes ----------
export type CloudError = 'cancelled' | 'popup-blocked' | 'not-invited' | 'wrong-password' | 'no-account' | 'weak-password' | 'offline' | 'other-pharmacy' | 'exists-online' | 'unknown'
export class CloudFailure extends Error {
  code: CloudError
  constructor(code: CloudError, msg?: string) { super(msg ?? code); this.code = code }
}

function authError(e: unknown): never {
  const code = (e as { code?: string })?.code ?? ''
  if (code === 'auth/network-request-failed') throw new CloudFailure('offline')
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/invalid-login-credentials') throw new CloudFailure('wrong-password')
  if (code === 'auth/user-not-found') throw new CloudFailure('no-account')
  if (code === 'auth/email-already-in-use') throw new CloudFailure('wrong-password')
  if (code === 'auth/weak-password') throw new CloudFailure('weak-password')
  throw new CloudFailure('unknown', code || String(e))
}

async function member(email: string) {
  const { db } = init()
  const snap = await getDoc(doc(db, `${PHARMACY}/members/${email.toLowerCase()}`))
  return snap.exists() ? (snap.data() as { role: string; active: boolean; userId: string }) : null
}

/** Connexion en ligne. create : première connexion (le compte Firebase est créé). */
export async function cloudSignIn(email: string, password: string, create: boolean) {
  const { auth } = init()
  try {
    if (create) {
      try { await createUserWithEmailAndPassword(auth, email, password) } catch (e) {
        // Compte déjà créé sur un autre téléphone : simple connexion
        if ((e as { code?: string }).code === 'auth/email-already-in-use') { create = false; await signInWithEmailAndPassword(auth, email, password) } else throw e
      }
    } else await signInWithEmailAndPassword(auth, email, password)
  } catch (e) { authError(e) }
  let m: Awaited<ReturnType<typeof member>> = null
  try { m = await member(email) } catch (e) { if ((e as { code?: string }).code !== 'permission-denied') throw e }
  if (!m || !m.active) {
    if (create && auth.currentUser) await deleteUser(auth.currentUser).catch(() => {})
    else await signOut(auth).catch(() => {})
    throw new CloudFailure('not-invited')
  }
  return m
}

/** Client OAuth « Web » du projet Firebase (public) : jeton Google accepté par Firebase. */
export const GOOGLE_WEB_CLIENT_ID = '424576196163-fn3l13mbt1h3fqnb5b1id8bvin34mt9t.apps.googleusercontent.com'

/**
 * Connexion avec Google. Navigateur : fenêtre Google. Application Android : sélecteur de compte du téléphone
 * (Google interdit sa page de connexion dans une application). Renvoie l'e-mail du compte, s'il est invité.
 */
export async function cloudSignInGoogle(): Promise<string> {
  const { auth } = init()
  let cred: UserCredential
  try {
    const { Capacitor } = await import('@capacitor/core')
    if (Capacitor.isNativePlatform()) {
      const { SocialLogin } = await import('@capgo/capacitor-social-login')
      await SocialLogin.initialize({ google: { webClientId: GOOGLE_WEB_CLIENT_ID, skipAuthOnlyAuthorizationAfterSignIn: true } })
      const res = await SocialLogin.login({ provider: 'google', options: {} })
      const idToken = (res.result as { idToken?: string | null }).idToken
      if (!idToken) throw new CloudFailure('unknown', 'google-no-token')
      cred = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken))
    } else {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      cred = await signInWithPopup(auth, provider)
    }
  } catch (e) {
    if (e instanceof CloudFailure) throw e
    const code = (e as { code?: string })?.code ?? String((e as Error)?.message ?? e)
    if (/popup-closed|cancelled-popup|canceled|cancelled|user.?cancel/i.test(code)) throw new CloudFailure('cancelled')
    if (code === 'auth/popup-blocked') throw new CloudFailure('popup-blocked')
    authError(e)
  }
  const email = cred.user.email?.toLowerCase()
  let m: Awaited<ReturnType<typeof member>> = null
  try { if (email) m = await member(email) } catch (e) { if ((e as { code?: string }).code !== 'permission-denied') throw e }
  if (!email || !m || !m.active) {
    // compte Google inconnu de la pharmacie : on ne garde pas le compte créé à l'instant
    if (getAdditionalUserInfo(cred)?.isNewUser) await deleteUser(cred.user).catch(() => {})
    else await signOut(auth).catch(() => {})
    throw new CloudFailure('not-invited')
  }
  return email
}

/** Nouvel appareil : remplace les données locales par celles de la pharmacie en ligne. */
export async function downloadAll(email: string, onProgress?: (n: number) => void) {
  const { db } = init()
  const base = createBlankState()
  const s: AppState = {
    ...base, users: [], categories: [], locations: [], suppliers: [], products: [], lots: [], balances: [], movements: [], sales: [],
    customerReturns: [], invoices: [], expenses: [], cashClosures: [], inventories: [], notifications: [], attendance: [], priceHistory: [],
    auditLogs: [], syncQueue: [], processedOps: [], counters: { sale: 0, invoice: 0 }, currentUserId: null,
    cloud: { connected: true, email: email.toLowerCase(), since: {} },
  }
  let next = s, count = 0
  for (const c of SYNCED) {
    const snap = await getDocs(collection(db, `${PHARMACY}/${c}`))
    const docs: Doc[] = []; let maxU = 0
    snap.forEach((d) => { const data = d.data(); maxU = Math.max(maxU, tsMs(data._u)); delete data._u; docs.push({ ...(data as Doc), id: d.id }) })
    next = merge(next, c, docs, maxU)
    count += docs.length; onProgress?.(count)
  }
  const me = next.users.find((u) => u.email.toLowerCase() === email.toLowerCase())
  if (!me) throw new CloudFailure('not-invited')
  setWholeState({ ...next, currentUserId: me.id })
  setSyncHook(upload)
  startListening()
  return me
}

/**
 * Téléphone de la pharmacie : met en ligne toutes les données locales (une seule fois).
 * Le compte du Responsable devient le propriétaire ; tous les comptes deviennent membres.
 */
export async function migrateUp(email: string, password: string, onProgress?: (done: number, total: number) => void) {
  const { auth, db } = init()
  const mail = email.toLowerCase()
  try { await signInWithEmailAndPassword(auth, mail, password) } catch (e) {
    const code = (e as { code?: string })?.code ?? ''
    if (code === 'auth/network-request-failed') throw new CloudFailure('offline')
    try { await createUserWithEmailAndPassword(auth, mail, password) } catch (e2) { authError(e2) }
  }
  const owner = await getDoc(doc(db, `${PHARMACY}/meta/owner`))
  if (owner.exists()) {
    throw new CloudFailure(owner.data().email === mail ? 'exists-online' : 'other-pharmacy')
  }
  const s = getState()
  const me = s.users.find((u) => u.email.toLowerCase() === mail)!
  // 1. Propriétaire + Responsable (autorisé par les règles tant qu'aucun propriétaire n'existe)
  const b = writeBatch(db)
  b.set(doc(db, `${PHARMACY}/meta/owner`), { email: mail, createdAt: new Date().toISOString() })
  b.set(doc(db, `${PHARMACY}/members/${mail}`), { role: 'manager', active: true, userId: me.id, displayName: me.displayName })
  await b.commit()
  // 2. Autres comptes, puis toutes les données
  const ops: Op[] = []
  for (const c of SYNCED) for (const x of items(s, c)) if (shareable(c, x)) ops.push({ c, id: x.id, data: toRemote(c, x) })
  const members = memberOps(null, s).filter((m) => m.email !== mail)
  if (members.length) { const mb = writeBatch(db); for (const m of members) mb.set(doc(db, `${PHARMACY}/members/${m.email}`), m.data); await mb.commit() }
  for (let i = 0; i < ops.length; i += 400) {
    const wb = writeBatch(db)
    for (const o of ops.slice(i, i + 400)) wb.set(doc(db, `${PHARMACY}/${o.c}/${o.id}`), o.data)
    await wb.commit()
    onProgress?.(Math.min(ops.length, i + 400), ops.length)
  }
  setWholeState({ ...getState(), cloud: { connected: true, email: mail, since: {} } })
  setSyncHook(upload)
  startListening()
  return ops.length
}

/** À l'ouverture de l'application sur un appareil déjà synchronisé. */
export function resume() {
  if (!getState().cloud?.connected) return
  init()
  setSyncHook(upload)
  // Firebase garde la session ; l'écoute démarre dès que l'authentification est restaurée.
  const un = auth!.onAuthStateChanged((u) => { if (u) { startListening(); un() } })
}

export const cloudUserEmail = () => auth?.currentUser?.email ?? null
