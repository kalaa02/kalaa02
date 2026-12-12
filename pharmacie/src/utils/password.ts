// Mots de passe locaux : PBKDF2-SHA256 (WebCrypto), sel aléatoire par compte.
const ITER = 150_000
const toHex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')
const fromHex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)))

export async function hashPassword(pwd: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pwd), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256)
  return { hash: toHex(bits), salt: toHex(salt) }
}

export async function verifyPassword(pwd: string, hash: string, salt: string) {
  const r = await hashPassword(pwd, salt)
  let diff = 0
  for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ r.hash.charCodeAt(i)
  return diff === 0 && r.hash.length === hash.length
}

export const MIN_PASSWORD = 6
export const isDemoUser = (email: string) => email.toLowerCase().endsWith('@demo.local')
