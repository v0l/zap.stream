import { NostrLink, RequestBuilder, type TaggedNostrEvent } from "@snort/system"
import { useRequestBuilder } from "@snort/system-react"
import { useMemo } from "react"

import { LIVE_STREAM_KINDS, StreamState } from "@/const"
import { findTag, getHost } from "@/event-tags"
import { NostrPrefix } from "@snort/shared"

export function useCurrentStreamFeed(link: NostrLink, leaveOpen = false, evPreload?: TaggedNostrEvent) {
  return useHostStreamsFeed(link, leaveOpen, evPreload).event
}

export function useHostStreamsFeed(
  link: NostrLink,
  leaveOpen = false,
  evPreload?: TaggedNostrEvent,
  selected?: string,
) {
  const sub = useMemo(() => {
    const b = new RequestBuilder(`current-event:${link.id}`)
    b.withOptions({
      leaveOpen,
    })
    if (link.type === NostrPrefix.PublicKey || link.type === NostrPrefix.Profile) {
      b.withFilter().authors([link.id]).kinds(LIVE_STREAM_KINDS).limit(10)
      b.withFilter().tag("p", [link.id]).kinds(LIVE_STREAM_KINDS).limit(10)
    } else {
      b.withFilter().link(link)
    }
    return b
  }, [link.id, leaveOpen])

  const q = useRequestBuilder(sub)

  return useMemo(() => {
    const events = [...q, ...(evPreload ? [evPreload] : [])]
    return { event: pickCurrentStream(link, events, selected), live: liveStreams(link, events) }
  }, [q, selected])
}

export function streamKey(ev: TaggedNostrEvent) {
  return NostrLink.fromEvent(ev).tagKey
}

function isByPubkey(link: NostrLink) {
  return link.type === NostrPrefix.PublicKey || link.type === NostrPrefix.Profile
}

function hostedStreams(link: NostrLink, events: Array<TaggedNostrEvent>) {
  const byPubkey = isByPubkey(link)
  return events
    .filter(a => (byPubkey ? getHost(a) === link.id : link.matchesEvent(a)))
    .sort((a, b) => b.created_at - a.created_at)
}

export function liveStreams(link: NostrLink, events: Array<TaggedNostrEvent>) {
  const latest = new Map<string, TaggedNostrEvent>()
  for (const ev of hostedStreams(link, events)) {
    const key = streamKey(ev)
    if (!latest.has(key)) latest.set(key, ev)
  }
  return [...latest.values()]
    .filter(a => findTag(a, "status") === StreamState.Live)
    .sort((a, b) => startsAt(b) - startsAt(a) || streamKey(a).localeCompare(streamKey(b)))
}

function startsAt(ev: TaggedNostrEvent) {
  return Number(findTag(ev, "starts") ?? 0)
}

export function pickCurrentStream(link: NostrLink, events: Array<TaggedNostrEvent>, selected?: string) {
  if (!isByPubkey(link)) return hostedStreams(link, events).at(0)
  const live = liveStreams(link, events)
  return live.find(a => streamKey(a) === selected) ?? live.at(0) ?? hostedStreams(link, events).at(0)
}
