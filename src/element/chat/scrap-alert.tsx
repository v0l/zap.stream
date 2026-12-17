import type { NostrEvent } from "@snort/system"
import { FormattedMessage } from "react-intl"
import classNames from "classnames"

import { Profile } from "../profile"
import { Text } from "../text"
import { formatZapAmount } from "@/number"

export const SCRUPLES_EXPLORER = "https://explorer.scruple.money/tx"

export interface ScrapReceipt {
  id: string
  senderPubkey: string
  createdAt: number
  /** paid amount in grains (base-10 integer string from the amount tag) */
  amountGrains: number
  txid: string
  vout: number
  memo: string
}

const HEX64 = /^[0-9a-f]{64}$/
const DIGITS = /^\d+$/

/**
 * Validate and parse a kind:9323 Scruple Scrap receipt event.
 * Returns undefined for malformed receipts (bad txid/vout/amount/payto).
 */
export function parseScrapReceipt(ev: NostrEvent): ScrapReceipt | undefined {
  if (ev.kind !== 9323) return undefined
  const tag = (n: string) => ev.tags.find(t => t[0] === n)?.[1] ?? ""
  const txid = tag("txid").toLowerCase()
  const vout = tag("vout")
  const amount = tag("amount")
  const payto = ev.tags.find(t => t[0] === "payto" && t[1] === "scruple")?.[2] ?? ""
  if (!HEX64.test(txid) || !DIGITS.test(vout) || !DIGITS.test(amount) || !payto) return undefined
  return {
    id: ev.id,
    senderPubkey: ev.pubkey,
    createdAt: ev.created_at,
    amountGrains: Number(amount),
    txid,
    vout: Number(vout),
    memo: ev.content || "",
  }
}

/**
 * Flatten receipt events into deduped parsed receipts, keyed by event id.
 * The same (txid, vout) seen across distinct event ids is counted once.
 */
export function parseScrapReceipts(events: Array<NostrEvent>): Map<string, ScrapReceipt> {
  const byId = new Map<string, ScrapReceipt>()
  const seenPayments = new Set<string>()
  for (const ev of events) {
    if (ev.kind !== 9323) continue
    const receipt = parseScrapReceipt(ev)
    if (!receipt) continue
    const paymentKey = `${receipt.txid}:${receipt.vout}`
    if (seenPayments.has(paymentKey)) continue
    seenPayments.add(paymentKey)
    byId.set(receipt.id, receipt)
  }
  return byId
}

export function scrapExplorerUrl(txid: string) {
  return `${SCRUPLES_EXPLORER}/${txid}`
}

interface ScrapAlertProps {
  receipt: ScrapReceipt
  className?: string
}

/**
 * Live-chat alert for a Scruple (XSL) Scrap tip — styled after ChatZap,
 * with the ℈ glyph and a link to the on-chain transaction.
 */
export function ScrapAlert({ receipt, className }: ScrapAlertProps) {
  return (
    <div
      className={classNames(
        "overflow-wrap rounded-xl border border-primary/30 bg-primary/5 px-3 py-2",
        className,
      )}
    >
      <div className="flex gap-2 items-center justify-between">
        <Profile pubkey={receipt.senderPubkey} className="min-w-0 truncate" />
        <a
          href={scrapExplorerUrl(receipt.txid)}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 text-primary font-semibold tabular-nums shrink-0 hover:underline"
          title={receipt.txid}
        >
          <span className="font-bold">℈</span>
          <FormattedMessage defaultMessage="{amount} grains" values={{ amount: formatZapAmount(receipt.amountGrains) }} />
        </a>
      </div>
      {receipt.memo && (
        <div className="text-sm text-layer-5 mt-1">
          <Text content={receipt.memo} tags={[]} />
        </div>
      )}
    </div>
  )
}
