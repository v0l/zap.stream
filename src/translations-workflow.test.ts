import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

const workflow = readFileSync(
  new URL("../.github/workflows/translations.yml", import.meta.url),
  "utf8",
)

describe("translations workflow", () => {
  test("checkout token falls back to the run token when GH_PAT is unset", () => {
    const match = workflow.match(/actions\/checkout@[\w]+[\s\S]*?token:\s*(\$\{\{[^}]+\}\})/)
    expect(match).not.toBeNull()
    const token = match?.[1] ?? ""
    expect(token).toContain("secrets.GH_PAT")
    expect(token).toContain("github.token")
    expect(token).toMatch(/secrets\.GH_PAT\s*\|\|\s*github\.token/)
  })

  test("sync job has only the write permission it needs to push", () => {
    const job = workflow.slice(workflow.indexOf("jobs:"))
    expect(job).toMatch(/permissions:\s*\n\s*contents:\s*write/)
    expect(job).toContain("git push")
  })
})
