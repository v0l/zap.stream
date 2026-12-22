import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { renderToString } from "react-dom/server"
import MoqPlayer from "./moq-player"

test("moq player canvas is slotted as the media element of media-controller", () => {
  const html = renderToString(<MoqPlayer stream="moq://example.com" id="test" />)
  expect(html).toContain('slot="media"')
})

function tsxFiles(dir: string): Array<string> {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return tsxFiles(path)
    return entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [path] : []
  })
}

test("every media-controller child that is the media element carries slot=media", () => {
  const files = tsxFiles(join(import.meta.dir, ".."))
  const offenders: Array<string> = []
  for (const file of files) {
    const src = readFileSync(file, "utf8")
    if (!src.includes("<MediaController")) continue
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
    const tags = code.match(/<(canvas|video|hls-video|HlsVideo)\b[^>]*>/g) ?? []
    for (const tag of tags) {
      if (!/slot=["']media["']/.test(tag)) offenders.push(`${file}: ${tag.replace(/\s+/g, " ").slice(0, 80)}`)
    }
  }
  expect(offenders).toEqual([])
})
