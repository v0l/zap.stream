import type { NostrEvent } from "@snort/system"
import { findTag, getHost } from "@/utils"

const TOTAL = 10
const SAME_CHANNEL = 3
const FOLLOWS_BEFORE_OTHERS = 6

function published(ev: NostrEvent) {
  return Number(findTag(ev, "published_at") ?? ev.created_at)
}

function videoKey(ev: NostrEvent) {
  const d = findTag(ev, "d")
  return d === undefined ? ev.id : `${ev.pubkey}:${d}`
}

export function listVideos<T extends NostrEvent>(events: ReadonlyArray<T>, muted: ReadonlySet<string>) {
  return events.filter(a => !muted.has(getHost(a))).sort((a, b) => published(b) - published(a))
}

export function pickMoreVideos<T extends NostrEvent>(
  events: ReadonlyArray<T>,
  { current, follows, muted }: { current: NostrEvent; follows: ReadonlySet<string>; muted: ReadonlySet<string> },
) {
  const seen = new Set([videoKey(current)])
  const unique = listVideos(events, muted).filter(a => {
    const key = videoKey(a)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  const channel = getHost(current)
  const same = unique.filter(a => getHost(a) === channel).slice(0, SAME_CHANNEL)
  const rest = unique.filter(a => getHost(a) !== channel)
  const followed = rest.filter(a => follows.has(getHost(a)))
  const slots = TOTAL - same.length
  const others = rest
    .filter(a => !follows.has(getHost(a)))
    .slice(0, slots - Math.min(followed.length, FOLLOWS_BEFORE_OTHERS))

  return [
    ...same.map(ev => ({ ev, sameChannel: true })),
    ...[...followed.slice(0, slots - others.length), ...others].map(ev => ({ ev, sameChannel: false })),
  ]
}
