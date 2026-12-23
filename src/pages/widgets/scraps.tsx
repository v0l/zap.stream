import { useEffect, useMemo, useRef, useState } from "react"
import { FormattedMessage } from "react-intl"

import { NostrPrefix, unixNow } from "@snort/shared"
import { NostrLink, type ToNostrEventTag } from "@snort/system"
import { useUserProfile } from "@snort/system-react"

import { useCurrentStreamFeed } from "@/hooks/current-stream-feed"
import { useMutedPubkeys } from "@/hooks/lists"
import { formatGrains, type ScrapReceipt, parseScrapSpeechParams, scrapExplorerUrl, useScrapReceipts } from "@/hooks/scraps"
import { pickVoice, speak, useVoices } from "@/text2speech"
import { getHost } from "@/event-tags"
import { Avatar } from "@/element/avatar"
import { getName } from "@/element/profile-name"
import classNames from "classnames"

export function useScrapQueue(receipts: Array<ScrapReceipt>, scrapTime = 10_000) {
  const mountedAt = useRef(unixNow())
  const shown = useRef(new Set<string>())
  const [current, setCurrent] = useState<ScrapReceipt>()

  const next = useMemo(
    () =>
      receipts
        .filter(a => a.createdAt >= mountedAt.current && !shown.current.has(a.id))
        .sort((a, b) => a.createdAt - b.createdAt)
        .at(0),
    [receipts, current],
  )

  useEffect(() => {
    if (current || !next) return
    shown.current.add(next.id)
    setCurrent(next)
  }, [current, next])

  useEffect(() => {
    if (!current) return
    const timeoutId = setTimeout(() => setCurrent(undefined), scrapTime)
    return () => clearTimeout(timeoutId)
  }, [current, scrapTime])

  return current
}

export function alertableScraps(receipts: Array<ScrapReceipt>, muted: Array<ToNostrEventTag>) {
  const mutedKeys = new Set(
    muted.filter((a): a is NostrLink => a instanceof NostrLink && a.type === NostrPrefix.PublicKey).map(a => a.id)
  )
  return receipts.filter(r => !mutedKeys.has(r.senderPubkey))
}

export function ScrapAlerts({ link }: { link: NostrLink }) {
  const currentEvent = useCurrentStreamFeed(link, true)
  const currentLink = useMemo(() => (currentEvent ? NostrLink.fromEvent(currentEvent) : undefined), [currentEvent])
  const host = currentEvent ? getHost(currentEvent) : undefined
  const receipts = useScrapReceipts(currentLink, true)
  const mutedPubkeys = useMutedPubkeys(host, true)
  const visible = useMemo(() => alertableScraps(receipts, mutedPubkeys), [receipts, mutedPubkeys])
  const scrap = useScrapQueue(visible)
  const { voiceURI, minGrains, volume } = useMemo(
    () => parseScrapSpeechParams(new URLSearchParams(window.location.search)),
    [],
  )
  const voices = useVoices()
  const voice = useMemo(() => pickVoice(voices, voiceURI), [voices, voiceURI])
  const spokenId = useRef<string>(undefined)

  useEffect(() => {
    const text = scrap?.memo ?? ""
    if (!scrap || !voice || spokenId.current === scrap.id) return
    spokenId.current = scrap.id
    if (text.length > 0 && scrap.amountGrains >= minGrains) {
      speak(voice, text, volume)
    }
  }, [scrap, voice, minGrains, volume])

  return (
    <div className="flex flex-col items-center p-4">
      {scrap && <ScrapAlertItem key={scrap.id} item={scrap} className="animate-[zap-alert_10s_ease-in-out_both]" />}
    </div>
  )
}

export function ScrapAlertItem({ item, className }: { item: ScrapReceipt; className?: string }) {
  const profile = useUserProfile(item.senderPubkey)
  const name = getName(item.senderPubkey, profile)

  return (
    <div
      className={classNames(
        "inline-flex items-center gap-4 max-w-[560px] rounded-2xl border border-primary/40 bg-layer-1 pl-3 pr-6 py-3 shadow-[0_0_32px_rgb(255_176_0/0.18)]",
        className,
      )}
    >
      <Avatar pubkey={item.senderPubkey} user={profile} size={56} className="border-2 border-primary" />
      <div className="flex flex-col min-w-0">
        <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
          <span className="font-bold leading-none">℈</span>
          {/* ids are explicit so the item also renders under a plain IntlProvider, without the formatjs build plugin */}
          <FormattedMessage id="I7514o" defaultMessage="Incoming scrap" />
        </span>
        <span className="font-display text-2xl font-extrabold leading-tight break-words">
          <FormattedMessage
            id="NtFwVh"
            defaultMessage="{name} scrapped {amount}"
            values={{
              name,
              amount: (
                <a
                  href={scrapExplorerUrl(item.txid)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary tabular-nums whitespace-nowrap hover:underline"
                >
                  <FormattedMessage
                    id="diji7y"
                    defaultMessage="{n} grains"
                    values={{ n: formatGrains(item.amountGrains) }}
                  />
                </a>
              ),
            }}
          />
        </span>
        {item.memo && item.memo.length > 0 && (
          <p dir="auto" className="text-lg text-layer-5 break-words">
            {item.memo}
          </p>
        )}
      </div>
    </div>
  )
}
