import { getDocument, GlobalWorkerOptions } from './beheer-pdf/pdf.min.mjs'

GlobalWorkerOptions.workerSrc = new URL('./beheer-pdf/pdf.worker.min.mjs', import.meta.url).href

const headers = ['datum', 'tijd', 'thuisteam', 'uitteam', 'thuis/uit', 'wedstrijdtype']
const matchTypes = new Map([
  ['competitie', 'competitie'],
  ['beker', 'beker'],
  ['bekerwedstrijd', 'beker'],
  ['oefen', 'oefen'],
  ['oefenwedstrijd', 'oefen'],
  ['nacompetitie', 'promotie'],
  ['promotie/degradatie', 'promotie'],
])

function normalizeClub(value) {
  return (value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function textRows(items) {
  const rows = []
  for (const item of items) {
    const text = item.str?.trim()
    if (!text) continue
    const [,,,, x, y] = item.transform
    const row = rows.find(row => Math.abs(row.y - y) <= 2)
    if (row) row.cells.push({ x, text })
    else rows.push({ y, cells: [{ x, text }] })
  }
  return rows.sort((a, b) => b.y - a.y).map(row => row.cells.sort((a, b) => a.x - b.x))
}

function parseMatch(values, ownClub) {
  const [dateText, time, home, away, venue, type] = values
  const dutchDate = dateText.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/)
  const date = dutchDate ? `${dutchDate[3]}-${dutchDate[2]}-${dutchDate[1]}` : dateText
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null
  const day = new Date(date + 'T00:00:00Z')
  if (Number.isNaN(day.valueOf()) || day.toISOString().slice(0, 10) !== date) return null

  const side = venue.toLowerCase()
  const matchType = matchTypes.get(type.toLowerCase())
  if (!home || !away || (side !== 'thuis' && side !== 'uit') || !matchType) return null

  const ownTeam = normalizeClub(side === 'thuis' ? home : away)
  if (ownTeam !== ownClub && !ownTeam.startsWith(ownClub + ' ')) return null
  return { date, time, opponent: side === 'thuis' ? away : home, thuis_of_uit: side, match_type: matchType }
}

export async function readSchedulePdf(file, clubName) {
  const ownClub = normalizeClub(clubName)
  if (!ownClub || file.size > 5_000_000) return null

  const data = new Uint8Array(await file.arrayBuffer())
  if (new TextDecoder().decode(data.subarray(0, 5)) !== '%PDF-') return null

  const task = getDocument({
    data,
    isEvalSupported: false,
    enableXfa: false,
    useWasm: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    verbosity: 0,
  })
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('PDF-uitlezen duurde te lang')), 12000)
  })
  const wait = promise => Promise.race([promise, deadline])

  try {
    const document = await wait(task.promise)
    if (document.numPages > 10) return null
    const fixtures = []
    for (let number = 1; number <= document.numPages; number++) {
      const page = await wait(document.getPage(number))
      const { items } = await wait(page.getTextContent())
      if (items.length > 3000) return null
      const rows = textRows(items)
      const header = rows.findIndex(row => row.length === headers.length &&
        row.every((cell, index) => cell.text.toLowerCase() === headers[index]))
      if (header < 0) return null

      const columns = rows[header]
      for (const row of rows.slice(header + 1)) {
        const line = row.map(cell => cell.text).join(' ')
        if (/^(\d+\s+wedstrijden?\s*\||pagina\s+\d+(?:\s*\/\s*\d+)?$)/i.test(line)) continue

        const values = headers.map(() => '')
        for (const cell of row) {
          const index = columns.findLastIndex(column => column.x <= cell.x + 2)
          if (index < 0) return null
          values[index] = [values[index], cell.text].filter(Boolean).join(' ')
        }
        const fixture = parseMatch(values, ownClub)
        if (!fixture || fixtures.length >= 100) return null
        fixtures.push(fixture)
      }
      page.cleanup()
    }
    return fixtures.length ? fixtures : null
  } finally {
    clearTimeout(timer)
    await task.destroy().catch(() => {})
  }
}
