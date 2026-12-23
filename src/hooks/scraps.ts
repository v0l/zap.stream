import { useMemo } from "react"
import { type NostrEvent, type NostrLink, RequestBuilder } from "@snort/system"
import { useRequestBuilder } from "@snort/system-react"

import { LIVE_STREAM_CHAT, SCRAP_RECEIPT } from "@/const"
import { numberParam, parseTextToSpeechParams } from "@/text2speech"
import { repliesTo } from "./zaps"

/**
 * Scruple (XSL) Layer-1 tips ("Scraps") are published by the sender's wallet as
 * public kind:9323 receipt events tagged to the stream coordinate.
 * Spec: mptfire/swc-spec, SPEC-SWC-SCRAPS.md §1
 */
export const SCRAP_EXPLORER_TX = "https://explorer.scruple.money/tx"

/** Protocol dust floor, in grains (1 XSL = 100,000,000 grains) */
export const SCRAP_DUST_FLOOR_GRAINS = 5_000

export interface ScrapReceipt {
  id: string
  senderPubkey: string
  createdAt: number
  /** paid amount in grains */
  amountGrains: number
  txid: string
  vout: number
  memo: string
}

const HEX64 = /^[0-9a-f]{64}$/
const DIGITS = /^\d+$/

/**
 * Validate a kind:9323 Scrap receipt. Malformed events return undefined and
 * are ignored rather than rendered.
 *
 * The amount and txid are taken from the sender's event as published; they are
 * not checked against the chain. The explorer link lets a viewer confirm.
 */
export function parseScrapReceipt(ev: NostrEvent): ScrapReceipt | undefined {
  if (ev.kind !== SCRAP_RECEIPT) return undefined
  const tag = (n: string) => ev.tags.find(t => t[0] === n)?.[1] ?? ""
  const txid = tag("txid").toLowerCase()
  const vout = tag("vout")
  const amount = tag("amount")
  const payto = ev.tags.find(t => t[0] === "payto" && t[1] === "scruple")?.[2] ?? ""
  if (!HEX64.test(txid) || !DIGITS.test(vout) || !DIGITS.test(amount) || !payto) return undefined
  const amountGrains = Number(amount)
  const voutIndex = Number(vout)
  // past Number.MAX_SAFE_INTEGER the value could no longer be shown accurately
  if (!Number.isSafeInteger(amountGrains) || !Number.isSafeInteger(voutIndex)) return undefined
  return {
    id: ev.id,
    senderPubkey: ev.pubkey,
    createdAt: ev.created_at,
    amountGrains,
    txid,
    vout: voutIndex,
    memo: ev.content || "",
  }
}

/**
 * Valid receipts from a feed, keyed by event id. A payment identified by the
 * same (txid, vout) in two events is kept once, so a tip is never counted twice.
 */
export function parseScrapReceipts(events: Array<NostrEvent>): Map<string, ScrapReceipt> {
  const byId = new Map<string, ScrapReceipt>()
  const seenPayments = new Set<string>()
  for (const ev of events) {
    if (ev.kind !== SCRAP_RECEIPT) continue
    const receipt = parseScrapReceipt(ev)
    if (!receipt) continue
    const paymentKey = `${receipt.txid}:${receipt.vout}`
    if (seenPayments.has(paymentKey)) continue
    seenPayments.add(paymentKey)
    byId.set(receipt.id, receipt)
  }
  return byId
}

/**
 * When a Scrap has a memo the sender's wallet may also cross-post it as a
 * live-chat message tagged `scrap-alert`. The kind:9323 receipt already shows
 * it, so that line is a duplicate.
 */
export function isScrapCrossPost(ev: NostrEvent) {
  return ev.kind === LIVE_STREAM_CHAT && ev.tags.some(t => t[0] === "scrap-alert")
}

export function scrapExplorerUrl(txid: string) {
  return `${SCRAP_EXPLORER_TX}/${txid}`
}

const GRAIN_UNITS: Array<[size: number, suffix: string]> = [
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
]

/** Short form used by Scruple wallets: 5k / 25k / 100k / 1.5M */
export function formatGrains(n: number): string {
  for (const [size, suffix] of GRAIN_UNITS) {
    if (n < size) continue
    const scaled = Number((n / size).toFixed(1))
    // the short form would need four digits (999,999 -> 1000k): show it in full
    return scaled < 1000 ? `${scaled}${suffix}` : `${n}`
  }
  return `${n}`
}

export function scrapsRequest(link?: NostrLink, leaveOpen = false) {
  const b = new RequestBuilder(`scraps:${link?.tagKey}`)
  if (link) {
    b.withOptions({ leaveOpen })
    for (const f of repliesTo(b, [link])) f.kinds([SCRAP_RECEIPT]).limit(200)
  }
  return b
}

export function useScrapReceipts(link?: NostrLink, leaveOpen = false) {
  const sub = useMemo(() => scrapsRequest(link, leaveOpen), [link?.tagKey, leaveOpen])

  const events = useRequestBuilder(sub)

  return useMemo(() => [...parseScrapReceipts(events ?? []).values()], [events])
}

export interface ScrapSpeechParams {
  voiceURI: string | null
  minGrains: number
  volume: number
}

/** Overlay URL params for the Scrap alert: `voiceURI` and `volume` as for zaps, plus `minGrains`. */
export function parseScrapSpeechParams(q: URLSearchParams): ScrapSpeechParams {
  const tts = parseTextToSpeechParams(q)
  return {
    voiceURI: tts.voiceURI,
    minGrains: numberParam(q, "minGrains", SCRAP_DUST_FLOOR_GRAINS),
    volume: tts.volume,
  }
}
