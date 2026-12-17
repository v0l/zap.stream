import "@/test/dom"
import { expect, test } from "bun:test"
import type { NostrEvent } from "@snort/system"
import { parseScrapReceipt, parseScrapReceipts } from "./scrap-alert"

function scrapEvent(overrides?: Partial<NostrEvent>): NostrEvent {
  return {
    id: "aa".repeat(32),
    pubkey: "bb".repeat(32),
    created_at: 1797400000,
    kind: 9323,
    tags: [
      ["a", "30311:cc".repeat(8) + "cc", "stream-1"],
      ["p", "dd".repeat(32)],
      ["txid", "11".repeat(32)],
      ["vout", "0"],
      ["amount", "25000"],
      ["payto", "scruple", "xsl1qexamplescrapaddress"],
    ],
    content: "gm stream!",
    sig: "00".repeat(64),
    ...overrides,
  } as NostrEvent
}

test("parses a valid kind:9323 Scrap receipt", () => {
  const r = parseScrapReceipt(scrapEvent())
  expect(r).toBeDefined()
  expect(r?.senderPubkey).toBe("bb".repeat(32))
  expect(r?.amountGrains).toBe(25000)
  expect(r?.txid).toBe("11".repeat(32))
  expect(r?.vout).toBe(0)
  expect(r?.memo).toBe("gm stream!")
})

test("rejects malformed receipts", () => {
  const cases: Array<Partial<NostrEvent>> = [
    { kind: 1311 }, // wrong kind
    { tags: [["txid", "not-hex"]] }, // bad txid
    { tags: [["txid", "11".repeat(32)], ["vout", "-1"]] }, // negative vout
    { tags: [["txid", "11".repeat(32)], ["amount", "12.5"]] }, // fractional grains
    { tags: [["txid", "11".repeat(32)], ["amount", "5000"]] }, // missing payto
    { tags: [["txid", "11".repeat(32)], ["payto", "lightning", "lnbc…"]] }, // wrong payto scheme
  ]
  for (const overrides of cases) {
    const ev = scrapEvent(overrides)
    expect(parseScrapReceipt(ev)).toBeUndefined()
  }
})

test("dedupes receipts by (txid, vout) but keeps distinct vouts", () => {
  const e1 = scrapEvent()
  // same txid, distinct vout — a separate payment, not a duplicate
  const e2 = scrapEvent({
    id: "bb".repeat(32),
    tags: scrapEvent()
      .tags.map(t => (t[0] === "vout" ? ["vout", "1"] : t))
      .concat([["payto", "scruple", "xsl1qexamplescrapaddress"]]),
  })
  const e3 = scrapEvent({ id: "cc".repeat(32) })
  const parsed = parseScrapReceipts([e1, e2, e3])
  // e1 + e3 survive (same txid:vout deduped), e2 has a distinct vout
  expect(parsed.size).toBe(2)
})

test("ignores non-9323 events in batch parsing", () => {
  const chat = scrapEvent({ kind: 1311, tags: [["a", "30311:x:stream-1"], ["scrap-alert", "1"]] })
  const parsed = parseScrapReceipts([chat])
  expect(parsed.size).toBe(0)
})
