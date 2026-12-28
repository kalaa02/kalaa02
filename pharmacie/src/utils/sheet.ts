import { downloadBlob } from './export'
// Lecture de tableaux : Excel (.xlsx, .xls), OpenDocument (.ods), CSV / texte collé depuis Excel.
import type { Cell } from '../data/tableImport'

export interface Sheet { name: string; rows: Cell[][] }

/** CSV / TSV / copier-coller : séparateur détecté (tabulation, point-virgule ou virgule), guillemets gérés. */
export function parseDelimited(text: string): Cell[][] {
  const t = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const first = t.split('\n').find((l) => l.trim()) ?? ''
  const count = (c: string) => first.split(c).length - 1
  const sep = count('\t') > 0 ? '\t' : count(';') >= count(',') && count(';') > 0 ? ';' : ','
  const rows: string[][] = []
  let row: string[] = [], cur = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) {
      if (c === '"' && t[i + 1] === '"') { cur += '"'; i++ }
      else if (c === '"') q = false
      else cur += c
    } else if (c === '"' && cur === '') q = true
    else if (c === sep) { row.push(cur); cur = '' }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = '' }
    else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

export async function readTableFile(file: File): Promise<Sheet[]> {
  const name = file.name.toLowerCase()
  if (/\.(csv|tsv|txt)$/.test(name)) {
    const buf = new Uint8Array(await file.arrayBuffer())
    let text = new TextDecoder('utf-8').decode(buf)
    if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf) // CSV enregistré par Excel (Windows)
    return [{ name: file.name, rows: parseDelimited(text) }]
  }
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true, dense: true })
  return wb.SheetNames.map((n) => ({
    name: n,
    rows: (XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[n], { header: 1, raw: true, defval: '', blankrows: false }) as Cell[][])
      .filter((r) => r.some((c) => String(c ?? '').trim() !== '')),
  })).filter((s) => s.rows.length > 0)
}

/** Modèle Excel à remplir (en-têtes + exemples). */
export async function downloadTemplate(fileName: string, headers: string[], rows: (string | number)[][]) {
  const XLSX = await import('xlsx')
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows])
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(12, h.length + 2) }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Données')
  downloadBlob(fileName, XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
}
