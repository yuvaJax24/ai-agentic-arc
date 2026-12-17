import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'
import * as XLSX from 'xlsx'

export const MIN_TEXT_CHARS = 200
export const CHUNK_CHARS = 150_000

/** Extracts plain text from an uploaded requirement or test case file. */
export async function extractText(fileName: string, data: Buffer): Promise<string> {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
  switch (ext) {
    case '.pdf': {
      const parser = new PDFParse({ data: new Uint8Array(data) })
      try {
        return (await parser.getText()).text
      } finally {
        await parser.destroy()
      }
    }
    case '.docx':
      return (await mammoth.extractRawText({ buffer: data })).value
    case '.xlsx':
    case '.csv': {
      const wb = XLSX.read(data, { type: 'buffer' })
      // Rows as JSON keep column names (TC ID, Steps, Expected Result...) next to each value.
      return wb.SheetNames.map((name) => `# Sheet: ${name}\n${JSON.stringify(XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '' }))}`).join('\n\n')
    }
    case '.md':
    case '.txt':
      return data.toString('utf8')
    default:
      throw new Error(`Unsupported file type: ${ext}`)
  }
}

/** Splits long documents at headings (or blank lines) into chunks below `max` characters. */
export function chunkByHeadings(text: string, max = CHUNK_CHARS): string[] {
  if (text.length <= max) return [text]
  const parts = text.split(/\n(?=#{1,6}\s|\d+(?:\.\d+)*\s+[A-Z])|\n{2,}/)
  const chunks: string[] = []
  let cur = ''
  for (const part of parts) {
    if (cur && cur.length + part.length + 1 > max) {
      chunks.push(cur)
      cur = ''
    }
    // a single oversized part is hard-split
    for (let i = 0; i < part.length; i += max) {
      const piece = part.slice(i, i + max)
      if (cur && cur.length + piece.length + 1 > max) {
        chunks.push(cur)
        cur = ''
      }
      cur = cur ? `${cur}\n${piece}` : piece
    }
  }
  if (cur) chunks.push(cur)
  return chunks
}
