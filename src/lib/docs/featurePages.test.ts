import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(process.cwd(), 'docs', 'features')

/** Message and note lines of every sequenceDiagram block in a page. */
export function sequenceMessageLines(markdown: string): string[] {
  const lines = markdown.split('\n')
  const found: string[] = []
  let inBlock = false
  let isSequence = false
  for (const line of lines) {
    if (line.startsWith('```mermaid')) {
      inBlock = true
      isSequence = false
    } else if (line.startsWith('```')) {
      inBlock = false
    } else if (inBlock) {
      if (line.trim().startsWith('sequenceDiagram')) isSequence = true
      else if (isSequence && line.includes(':')) found.push(line)
    }
  }
  return found
}

describe('feature pages: sequence diagrams stay parseable', () => {
  const pages = readdirSync(DIR).filter((f) => f.endsWith('.md'))

  it('finds the feature pages', () => {
    expect(pages.length).toBeGreaterThan(0)
  })

  it('detects a semicolon in a message', () => {
    const md = '```mermaid\nsequenceDiagram\n  A->>B: one; two\n```'
    expect(sequenceMessageLines(md)).toHaveLength(1)
  })

  for (const page of pages) {
    it(`${page} has no semicolon or <placeholder> in a sequence message`, () => {
      const text = readFileSync(join(DIR, page), 'utf8')
      const bad = sequenceMessageLines(text).filter((l) => {
        const msg = l.slice(l.indexOf(':') + 1)
        return msg.includes(';') || /<[^<>\s][^<>]*>/.test(msg)
      })
      expect(bad).toEqual([])
    })
  }
})
