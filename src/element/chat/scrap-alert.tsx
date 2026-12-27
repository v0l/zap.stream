import dayjs from "dayjs"
import { FormattedMessage } from "react-intl"
import classNames from "classnames"

import { formatGrains, type ScrapReceipt, scrapExplorerUrl } from "@/hooks/scraps"
import { Profile } from "../profile"
import { Text } from "../text"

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
      title={dayjs(receipt.createdAt * 1000).format("MMM D, h:mm A")}
    >
      <div className="flex gap-2 items-center justify-between">
        <Profile pubkey={receipt.senderPubkey} className="min-w-0 truncate" />
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="rounded bg-layer-3 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-layer-5"
            title="Sender-declared kind:9323 receipt; not verified on-chain"
          >
            <FormattedMessage defaultMessage="unverified" />
          </span>
          <a
            href={scrapExplorerUrl(receipt.txid)}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-primary font-semibold tabular-nums hover:underline"
            title={receipt.txid}
          >
            <span className="font-bold">℈</span>
            <FormattedMessage defaultMessage="{amount} grains" values={{ amount: formatGrains(receipt.amountGrains) }} />
          </a>
        </div>
      </div>
      {receipt.memo && (
        <div className="text-sm text-layer-5 mt-1">
          <Text content={receipt.memo} tags={[]} />
        </div>
      )}
    </div>
  )
}
