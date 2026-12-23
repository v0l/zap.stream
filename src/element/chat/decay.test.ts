import { describe, expect, test } from "bun:test"

import { parseDecay, withoutDecayed } from "./decay"

describe("chat message decay", () => {
  const events = [{ created_at: 100 }, { created_at: 71 }, { created_at: 70 }, { created_at: 10 }]

  test("drops messages once they are n seconds old", () => {
    expect(withoutDecayed(events, 30, 100)).toEqual([{ created_at: 100 }, { created_at: 71 }])
  })

  test("keeps every message when off", () => {
    expect(withoutDecayed(events, undefined, 100)).toBe(events)
  })

  test("only a positive number of seconds turns it on", () => {
    expect(parseDecay("30")).toBe(30)
    for (const value of [null, undefined, "", "0", "-5", "abc", "Infinity"]) {
      expect(parseDecay(value)).toBeUndefined()
    }
  })
})
