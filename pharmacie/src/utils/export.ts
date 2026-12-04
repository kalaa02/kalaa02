// Exports CSV (ouvrables dans Excel, séparateur « ; », BOM UTF-8) et téléchargement de fichiers.
export function downloadBlob(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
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
