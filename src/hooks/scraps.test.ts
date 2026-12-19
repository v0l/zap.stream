import "@/test/dom"
import { expect, test } from "bun:test"
import { NostrLink, type NostrEvent, type TaggedNostrEvent } from "@snort/system"
import {
  SCRAP_DUST_FLOOR_GRAINS,
  formatGrains,
  isScrapCrossPost,
  parseScrapReceipt,
  parseScrapReceipts,
  parseScrapSpeechParams,
  scrapsRequest,
} from "./scraps"

const SENDER = "a".repeat(64)
const HOST = "b".repeat(64)
const TXID = "11".repeat(32)

function tags(): NostrEvent["tags"] {
  return [
    ["a", `30311:${HOST}:stream-1`],
    ["p", HOST],
    ["txid", TXID],
    ["vout", "0"],
    ["amount", "25000"],
    ["payto", "scruple", "xsl1qexamplescrapaddress"],
  ]
}

function scrapEvent(overrides?: Partial<NostrEvent>): NostrEvent {
  return {
    id: "bb".repeat(32),
    pubkey: SENDER,
    created_at: 1797400000,
    kind: 9323,
    tags: tags(),
    content: "gm stream!",
    sig: "00".repeat(64),
    ...overrides,
  } as NostrEvent
}

function withTag(name: string, value: string) {
  return tags().map(t => (t[0] === name ? [name, value] : t))
}

function withoutTag(name: string) {
  return tags().filter(t => t[0] !== name)
}

test("parses a valid kind:9323 Scrap receipt", () => {
  expect(parseScrapReceipt(scrapEvent())).toEqual({
    id: "bb".repeat(32),
    senderPubkey: SENDER,
    createdAt: 1797400000,
    amountGrains: 25000,
    txid: TXID,
    vout: 0,
    memo: "gm stream!",
  })
})

test("parses the sample receipt from the handover", () => {
  // verbatim, except that a relay would also deliver id and sig
  const sample = {
    ...JSON.parse(
      `{"kind":9323,"created_at":1797400000,"pubkey":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","tags":[["a","30311:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:stream-1"],["p","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],["txid","1111111111111111111111111111111111111111111111111111111111111111"],["vout","0"],["amount","5000"],["payto","scruple","xsl1qexamplescrapaddress0000000000000000000000000000000000000000"]],"content":"gm stream!"}`,
    ),
    id: "cc".repeat(32),
    sig: "00".repeat(64),
  } as NostrEvent
  const receipt = parseScrapReceipt(sample)
  expect(receipt?.amountGrains).toBe(5000)
  expect(receipt?.txid).toBe(TXID)
  expect(formatGrains(receipt?.amountGrains ?? 0)).toBe("5k")
})

test("an upper-case txid is normalised", () => {
  expect(parseScrapReceipt(scrapEvent({ tags: withTag("txid", TXID.toUpperCase()) }))?.txid).toBe(TXID)
})

test("rejects malformed receipts", () => {
  const malformed: Array<[string, Partial<NostrEvent>]> = [
    ["another event kind", { kind: 1311 }],
    ["a txid that is not hex", { tags: withTag("txid", "not-hex") }],
    ["a txid of the wrong length", { tags: withTag("txid", "11".repeat(31)) }],
    ["no txid", { tags: withoutTag("txid") }],
    ["a negative vout", { tags: withTag("vout", "-1") }],
    ["a fractional amount", { tags: withTag("amount", "12.5") }],
    ["an amount in exponent notation", { tags: withTag("amount", "2.5e4") }],
    ["no amount", { tags: withoutTag("amount") }],
    ["no payto", { tags: withoutTag("payto") }],
    ["a payto for another payment method", { tags: withTag("payto", "lightning") }],
    ["a payto with no address", { tags: [...withoutTag("payto"), ["payto", "scruple"]] }],
    ["an amount too large to show exactly", { tags: withTag("amount", "9007199254740992") }],
  ]
  for (const [why, overrides] of malformed) {
    expect(parseScrapReceipt(scrapEvent(overrides)), why).toBeUndefined()
  }
})

test("the same payment in two events is kept once, a second vout is a second tip", () => {
  const first = scrapEvent()
  // republished under another event id, by the same or another key
  const repost = scrapEvent({ id: "cc".repeat(32) })
  // same transaction, different output: a separate payment
  const secondTip = scrapEvent({ id: "dd".repeat(32), tags: withTag("vout", "1") })
  const parsed = parseScrapReceipts([first, repost, secondTip])
  expect([...parsed.keys()]).toEqual(["bb".repeat(32), "dd".repeat(32)])
  expect(parsed.get("dd".repeat(32))?.vout).toBe(1)
})

test("a feed of chat and malformed receipts yields no scraps", () => {
  const chat = scrapEvent({ kind: 1311, tags: [["a", `30311:${HOST}:stream-1`], ["scrap-alert", "1"]] })
  const broken = scrapEvent({ id: "ee".repeat(32), tags: withTag("amount", "many") })
  expect(parseScrapReceipts([chat, broken]).size).toBe(0)
})

test("only a live-chat message tagged scrap-alert is a cross-post", () => {
  const crossPost = scrapEvent({ kind: 1311, tags: [["a", `30311:${HOST}:stream-1`], ["scrap-alert", "1"]] })
  expect(isScrapCrossPost(crossPost)).toBe(true)
  expect(isScrapCrossPost(scrapEvent({ kind: 1311 }))).toBe(false)
  // the tag on any other kind does not hide the event
  expect(isScrapCrossPost(scrapEvent({ tags: [...tags(), ["scrap-alert", "1"]] }))).toBe(false)
})

test("grains are shown in the short form Scruple wallets use", () => {
  const cases: Array<[number, string]> = [
    [500, "500"],
    [SCRAP_DUST_FLOOR_GRAINS, "5k"],
    [1_500, "1.5k"],
    [25_000, "25k"],
    [100_000, "100k"],
    [1_500_000, "1.5M"],
    [2_000_000_000, "2G"],
    // the short form would need four digits (999,999 -> 1000k)
    [999_999, "999999"],
  ]
  expect(SCRAP_DUST_FLOOR_GRAINS).toBe(5_000)
  for (const [grains, shown] of cases) {
    expect(formatGrains(grains), `${grains} grains`).toBe(shown)
  }
})

test("scrap receipts are requested for the stream coordinate from every relay", () => {
  const stream: TaggedNostrEvent = {
    id: "1".repeat(64),
    pubkey: HOST,
    kind: 30311,
    created_at: 1,
    tags: [["d", "stream-1"]],
    content: "",
    sig: "",
    relays: ["wss://relay.snort.social/"],
  }
  const filters = scrapsRequest(NostrLink.fromEvent(stream), true).buildRaw()
  expect(filters).toHaveLength(1)
  expect(filters[0]).toMatchObject({ kinds: [9323], "#a": [`30311:${HOST}:stream-1`], limit: 200 })
  expect(filters[0].relays).toBeUndefined()
})

test("no stream means no request", () => {
  expect(scrapsRequest().buildRaw()).toEqual([])
})

test("speech settings are read in grains and default to the dust floor", () => {
  expect(parseScrapSpeechParams(new URLSearchParams(""))).toEqual({
    voiceURI: null,
    minGrains: SCRAP_DUST_FLOOR_GRAINS,
    volume: 1,
  })
  expect(parseScrapSpeechParams(new URLSearchParams("?voiceURI=Voice&minGrains=25000&volume=0.5"))).toEqual({
    voiceURI: "Voice",
    minGrains: 25000,
    volume: 0.5,
  })
  // a zap overlay's minSats carries over when the URL is reused; it does not apply to grains
  expect(parseScrapSpeechParams(new URLSearchParams("?minSats=100")).minGrains).toBe(SCRAP_DUST_FLOOR_GRAINS)
  expect(parseScrapSpeechParams(new URLSearchParams("?minGrains=abc")).minGrains).toBe(SCRAP_DUST_FLOOR_GRAINS)
})
