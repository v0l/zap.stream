import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"

function unlayeredSelectors(css: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  const layerDepths: number[] = []
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === "{") {
      const head = css.slice(start, i).trim()
      if (head.startsWith("@layer")) layerDepths.push(depth)
      else if (depth === 0 && !head.startsWith("@")) out.push(head)
      depth++
      start = i + 1
    } else if (c === "}") {
      depth--
      if (layerDepths.at(-1) === depth) layerDepths.pop()
      start = i + 1
    } else if (c === ";") {
      start = i + 1
    }
  }
  return out
}

test("global focus-visible rules sit in a layer so utilities can override them", () => {
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8")
  const unlayered = unlayeredSelectors(css).filter(s => s.includes(":focus-visible"))
  expect(unlayered).toEqual([])
})
