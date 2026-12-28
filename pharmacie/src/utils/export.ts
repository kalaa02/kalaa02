// Exports CSV (ouvrables dans Excel, séparateur « ; », BOM UTF-8) et téléchargement de fichiers.
export function downloadBlob(name: string, content: BlobPart, type: string) {
  const blob = new Blob([content], { type })
  // Application Android : le téléchargement direct n'existe pas dans la vue web → fichier enregistré puis partagé
  void (async () => {
    try {
      const { Capacitor } = await import('@capacitor/core')
      if (Capacitor.isNativePlatform()) { await shareNative(name, blob); return }
    } catch (e) { console.warn('partage', e) }
    webDownload(name, blob)
  })()
}

async function shareNative(name: string, blob: Blob) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
  const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob) })
  const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache })
  await Share.share({ title: name, files: [uri], dialogTitle: 'Enregistrer ou envoyer le fichier' })
}

function webDownload(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function toCsv(head: string[], rows: (string | number)[][], meta: string[] = []) {
  const esc = (v: string | number) => {
    const s = String(v ?? '')
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [...meta.map((m) => esc(m)), ...(meta.length ? [''] : []), head.map(esc).join(';'), ...rows.map((r) => r.map(esc).join(';'))].join('\r\n')
}

export function downloadCsv(name: string, head: string[], rows: (string | number)[][], meta: string[] = []) {
  const stamp = new Date().toISOString().slice(0, 10)
  const m = [...meta, `Généré le ${new Date().toLocaleString('fr-FR')}`]
  downloadBlob(`${name}_${stamp}.csv`, '﻿' + toCsv(head, rows, m), 'text/csv;charset=utf-8')
}
