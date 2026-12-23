import { NostrPrefix, dedupe, removeUndefined, sanitizeRelayUrl } from "@snort/shared"
import { EventKind, type NostrEvent, NostrLink, RequestBuilder, type TaggedNostrEvent } from "@snort/system"
import { useEventReactions, useRequestBuilder } from "@snort/system-react"
import { type ReactNode, createContext, useContext, useMemo, useState } from "react"
import { LIVE_STREAM_CHAT, LIVE_STREAM_CLIP, LIVE_STREAM_RAID, SCRAP_RECEIPT } from "@/const"
import { useCurrentStreamFeed } from "@/hooks/current-stream-feed"
import { useZapGoal } from "@/hooks/goals"
import { repliesTo, zapReceiptsFor } from "@/hooks/zaps"
import { type StreamInfo, extractStreamInfo } from "@/utils"

interface StreamState {
  link: NostrLink
  event?: NostrEvent
  goal?: NostrEvent
  relays: string[]
  showDetails: boolean
  info?: StreamInfo
  feed: Array<TaggedNostrEvent>
  reactions: ReturnType<typeof useEventReactions>
  update: (fn: (c: StreamState) => StreamState) => void
}

const StreamContext = createContext<StreamState | undefined>(undefined)

export function StreamContextProvider({
  children,
  link,
  evPreload,
}: {
  children?: ReactNode
  link: NostrLink
  evPreload?: TaggedNostrEvent
}) {
  const event = useCurrentStreamFeed(link, true, evPreload)
  const [state, setState] = useState<StreamState>({
    link,
    showDetails: false,
    relays: link.relays ?? [],
    feed: [],
    reactions: {
      deletions: [],
      reactions: {
        all: [],
        positive: [],
        negative: [],
      },
      replies: [],
      reposts: [],
      zaps: [],
      others: {},
    },
    update: () => {},
  })

  // Extract goal tag from stream event and load the goal
  const info = extractStreamInfo(event)
  const goal = useZapGoal(info.goal)

  // Extract relays from stream event
  const relays = useMemo(() => {
    return dedupe(removeUndefined(event?.tags.filter(a => a[0] === "relays").map(a => sanitizeRelayUrl(a[1])) ?? []))
  }, [event?.id])

  const eventLink = useMemo(
    () =>
      event
        ? NostrLink.fromEvent(event)
        : link.type === NostrPrefix.Address || link.type === NostrPrefix.Event
          ? link
          : undefined,
    [event?.id, link],
  )
  const goalLink = useMemo(() => (goal ? NostrLink.fromEvent(goal) : null), [goal?.id])

  const rb = useMemo(() => {
    const rb = new RequestBuilder(`stream:${link.tagKey}`)
    rb.withOptions({
      leaveOpen: true,
    })
    if (eventLink) {
      for (const f of repliesTo(rb, [eventLink])) {
        f.kinds([LIVE_STREAM_CHAT, LIVE_STREAM_RAID, LIVE_STREAM_CLIP]).limit(200).relay(relays)
      }
      // Scrap receipts are tagged to the same coordinate, but get their own
      // filter so they never displace chat from its 200-event window
      for (const f of repliesTo(rb, [eventLink])) f.kinds([SCRAP_RECEIPT]).limit(200).relay(relays)
      for (const f of zapReceiptsFor(rb, [eventLink])) f.relay(relays)
    } else if (link.type === NostrPrefix.PublicKey || link.type === NostrPrefix.Profile) {
      rb.withFilter()
        .kinds([LIVE_STREAM_CHAT, LIVE_STREAM_RAID, LIVE_STREAM_CLIP])
        .authors([link.id])
        .limit(200)
        .relay(relays)
      rb.withFilter().kinds([EventKind.ZapReceipt]).authors([link.id]).relay(relays)
      // Scrap receipts carry the host as #p; scoped to the profile link
      rb.withFilter().kinds([SCRAP_RECEIPT]).tag("p", [link.id]).limit(200).relay(relays)
    } else if (link.type === NostrPrefix.Address || link.type === NostrPrefix.Event) {
      const authorTag = event?.tags.find((t: string[]) => t[0] === "p")
      if (authorTag) {
        rb.withFilter()
          .kinds([LIVE_STREAM_CHAT, LIVE_STREAM_RAID, LIVE_STREAM_CLIP])
          .authors([authorTag[1]])
          .limit(200)
          .relay(relays)
        rb.withFilter().kinds([EventKind.ZapReceipt]).authors([authorTag[1]]).relay(relays)
      } else {
        rb.withFilter().kinds([LIVE_STREAM_CHAT, LIVE_STREAM_RAID, LIVE_STREAM_CLIP]).limit(200).relay(relays)
        rb.withFilter().kinds([EventKind.ZapReceipt]).limit(200).relay(relays)
      }
    }
    if (goalLink) {
      for (const f of zapReceiptsFor(rb, [goalLink])) f.relay(relays)
    }

    return rb
  }, [link, event?.id, eventLink, goalLink, relays])

  const feed = useRequestBuilder(rb)
  const reactions = useEventReactions(eventLink ?? link, feed)

  const streamState = {
    ...state,
    link: eventLink ?? link,
    event,
    goal,
    relays,
    feed,
    info,
    reactions,
    update: (fn: (c: StreamState) => StreamState) => {
      setState(x => {
        return {
          ...x,
          ...fn(x),
        }
      })
    },
  }

  return <StreamContext.Provider value={streamState}>{children}</StreamContext.Provider>
}

export function useStream() {
  const ctx = useContext(StreamContext)
  if (!ctx) {
    throw new Error("Context doesnt exist!")
  }
  return ctx
}
