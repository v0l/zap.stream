import { FormattedMessage } from "react-intl"
import { EventKind, type NostrEvent, NostrLink, type ParsedZap, type TaggedNostrEvent } from "@snort/system"
import { useEventFeed, useEventReactions, useUserProfile } from "@snort/system-react"
import { removeUndefined, unixNow, NostrPrefix } from "@snort/shared"
import { Fragment, useEffect, useMemo } from "react"

import { Icon } from "../icon"
import Spinner from "../spinner"
import { Text } from "../text"
import { Profile } from "../profile"
import { ChatMessage } from "./chat-message"
import { Goal } from "../goal"
import { BadgeInfo } from "../badge"
import { WriteMessage } from "./write-message"
import useEmoji, { packId } from "@/hooks/emoji"
import { useMutedPubkeys } from "@/hooks/lists"
import { useBadgeAwards } from "@/hooks/badges"
import { useLogin } from "@/hooks/login"
import { formatZapAmount } from "@/number"
import { LIVE_STREAM_CHAT, LIVE_STREAM_CLIP, LIVE_STREAM_RAID, LIVE_STREAM_SCRAPS, WEEK } from "@/const"
import { findTag, getHost, getTagValues, safeMediaUrl, uniqBy } from "@/utils"
import { TopZappers } from "../top-zappers"
import { Link, useNavigate } from "react-router"
import classNames from "classnames"
import { useStream } from "../stream/stream-state"
import { useHideHeader, useLayout } from "@/pages/layout/context"
import { TwitchChatMessage } from "./twitch"
import { useLegacyChatFeed } from "@/hooks/legacy-chat"
import type { ExternalChatEvent } from "@/service/chat/types"
import { YoutubeChatMessage } from "./youtube"
import { KickChatMessage } from "./kick"
import { ScrapAlert, parseScrapReceipts } from "./scrap-alert"

function BadgeAward({ ev }: { ev: NostrEvent }) {
  const badge = findTag(ev, "a") ?? ""
  const [k, pubkey, d] = badge.split(":")
  const awardees = getTagValues(ev.tags, "p")
  const badgeLink = useMemo(() => new NostrLink(NostrPrefix.Address, d, Number(k), pubkey), [badge])
  const event = useEventFeed(badgeLink)
  return (
    <div className="badge-award">
      {event && <BadgeInfo ev={event} />}
      <p>awarded to</p>
      <div className="badge-awardees">
        {awardees.map(pk => (
          <Profile key={pk} pubkey={pk} />
        ))}
      </div>
    </div>
  )
}

export function LiveChat({
  canWrite,
  showTopZappers,
  adjustLayout,
  showGoal,
  showScrollbar,
  height,
  className,
  autoRaid,
  showBadges,
  showHeader,
}: {
  showHeader?: boolean
  canWrite?: boolean
  showTopZappers?: boolean
  adjustLayout?: boolean
  showGoal?: boolean
  showScrollbar?: boolean
  height?: number
  className?: string
  autoRaid?: boolean
  showBadges?: boolean
}) {
  const streamContext = useStream()
  const login = useLogin()
  const layoutContext = useLayout()

  // Use data from context
  const link = streamContext.link
  const feed = streamContext.feed
  const goal = streamContext.goal
  const event = streamContext.event
  const relays = streamContext.relays

  const host = event ? getHost(event) : undefined
  const started = useMemo(() => {
    const starts = findTag(event, "starts")
    return starts ? Number(starts) : unixNow() - WEEK
  }, [event])
  const { awards } = useBadgeAwards(host)

  const hostMutedPubkeys = useMutedPubkeys(host, true)
  const userEmojiPacks = useEmoji(login?.pubkey)
  const channelEmojiPacks = useEmoji(host)
  const allEmojiPacks = useMemo(() => {
    return uniqBy(userEmojiPacks.concat(channelEmojiPacks), packId)
  }, [userEmojiPacks, channelEmojiPacks])

  const reactions = useEventReactions(link, feed)
  // kind:9323 Scruple (XSL) Scrap receipts, deduped by (txid, vout)
  const scrapReceipts = useMemo(() => parseScrapReceipts(feed), [feed])
  const legacyChat = useLegacyChatFeed({ enable: host === login?.pubkey })
  const events = useMemo(() => {
    const extra = []
    const starts = findTag(event, "starts")
    if (starts) {
      extra.push({ kind: -1, created_at: Number(starts) } as TaggedNostrEvent)
    }
    const ends = findTag(event, "ends")
    if (ends) {
      extra.push({ kind: -2, created_at: Number(ends) } as TaggedNostrEvent)
    }
    for (const tc of legacyChat.events) {
      extra.push({
        kind: -3,
        id: tc.id,
        created_at: tc.created_at,
        chat: tc,
      } as unknown as TaggedNostrEvent)
    }
    const twInfo = legacyChat.twitch?.getInfo()
    if (twInfo?.connected) {
      extra.push({
        kind: -4,
        created_at: twInfo.connected,
        pubkey: twInfo.name,
        sig: twInfo.provider_name,
      } as TaggedNostrEvent)
    }
    const ytInfo = legacyChat.youtube?.getInfo()
    if (ytInfo?.connected) {
      extra.push({
        kind: -4,
        created_at: ytInfo.connected,
        pubkey: ytInfo.name,
        sig: ytInfo.provider_name,
      } as TaggedNostrEvent)
    }
    const kkInfo = legacyChat.kick?.getInfo()
    if (kkInfo?.connected) {
      extra.push({
        kind: -4,
        created_at: kkInfo.connected,
        pubkey: kkInfo.name,
        sig: kkInfo.provider_name,
      } as TaggedNostrEvent)
    }
    return removeUndefined([...feed, ...awards.map(a => a.event), ...extra])
      .filter(a => a.created_at >= started && (!ends || a.created_at <= Number(ends)))
      .sort((a, b) => b.created_at - a.created_at)
  }, [feed, awards, event, started, legacyChat.events, legacyChat.twitch, legacyChat.youtube, legacyChat.kick])

  useHideHeader(adjustLayout ?? false)
  useEffect(() => {
    streamContext.update(c => (c.showDetails === !adjustLayout ? c : { ...c, showDetails: !adjustLayout }))
  }, [adjustLayout])

  const filteredEvents = useMemo(() => {
    return events.filter(e => {
      if (!e.pubkey) return true // injected content
      const author = NostrLink.publicKey(e.pubkey)
      return (
        !(login?.state?.muted.some(a => a.equals(author)) ?? false) && !hostMutedPubkeys.some(a => a.equals(author))
      )
    })
  }, [events, login?.state?.version, hostMutedPubkeys])

  return (
    <div className={classNames("flex flex-col gap-1", className)} style={height ? { height: `${height}px` } : {}}>
      {adjustLayout && (
        <button
          type="button"
          className="min-h-2 my-2 block w-full"
          onClick={() => {
            streamContext.update(c => {
              c.showDetails = !c.showDetails
              return { ...c }
            })
            layoutContext.update(c => {
              c.showHeader = !streamContext.showDetails
              return { ...c }
            })
          }}
        >
          <div className="h-2 bg-layer-3 rounded-full w-10 mx-auto"></div>
        </button>
      )}
      {showHeader && (
        <h2 className="font-sans text-[15px] font-semibold tracking-normal px-4 pt-4 pb-1">
          <FormattedMessage defaultMessage="Stream chat" />
        </h2>
      )}
      {(showTopZappers ?? true) && reactions.zaps.length > 0 && (
        <div
          className={classNames("flex shrink-0 gap-1.5 overflow-x-auto scrollbar-hidden", { "px-4 pb-1": showHeader })}
        >
          <TopZappers
            zaps={reactions.zaps}
            avatarSize={20}
            className="shrink-0 rounded-full bg-layer-2 py-1 pl-1 pr-2.5 text-sm font-semibold tabular-nums"
          />
        </div>
      )}
      {(showGoal ?? true) && goal && (
        <div className={classNames({ "px-4": showHeader })}>
          <Goal ev={goal} />
        </div>
      )}
      <div
        className={classNames("flex flex-col-reverse grow gap-2.5 overflow-y-auto min-h-0", {
          "scrollbar-hidden": !(showScrollbar ?? true),
          "px-4 py-2 border-t border-layer-3": showHeader,
        })}
      >
        {filteredEvents.map((a, i) => {
          const currentDate = new Date(a.created_at * 1000).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })
          const prevDate =
            i > 0
              ? new Date(filteredEvents[i - 1].created_at * 1000).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })
              : null
          const showDateSeparator = prevDate && currentDate !== prevDate

          const mapper = () => {
            switch (a.kind) {
              case -1:
              case -2: {
                return (
                  <div
                    className="flex items-center gap-3 text-xs font-semibold text-layer-4 py-1"
                    key={`${a.kind}-${a.created_at}`}
                  >
                    <span className="h-px flex-1 bg-layer-3" />
                    {a.kind === -1 ? (
                      <FormattedMessage defaultMessage="Stream started" />
                    ) : (
                      <FormattedMessage defaultMessage="Stream ended" />
                    )}
                    <span className="h-px flex-1 bg-layer-3" />
                  </div>
                )
              }
              case -3: {
                const externalChat = "chat" in a ? (a.chat as ExternalChatEvent) : undefined
                switch (externalChat?.feed) {
                  case "twitch": {
                    return (
                      <TwitchChatMessage
                        ev={externalChat}
                        key={a.id}
                        created_at={a.created_at}
                        badges={legacyChat.badges}
                      />
                    )
                  }
                  case "youtube": {
                    return <YoutubeChatMessage ev={externalChat} key={a.id} badges={legacyChat.badges} />
                  }
                  case "kick": {
                    return <KickChatMessage ev={externalChat} key={a.id} badges={legacyChat.badges} />
                  }
                  default: {
                    return <div>{JSON.stringify(externalChat)}</div>
                  }
                }
              }
              case -4: {
                return (
                  <div className="text-center text-xs text-layer-4">
                    <FormattedMessage
                      defaultMessage="{provider} chat {channel} connected!"
                      values={{
                        channel: `'${a.pubkey}'`,
                        provider: a.sig,
                      }}
                    />
                  </div>
                )
              }
              case EventKind.BadgeAward: {
                return <BadgeAward ev={a} key={a.id} />
              }
              case LIVE_STREAM_CHAT: {
                // cross-posted Scrap alert (kind:9323 receipt covers it) — hide
                if (findTag(a, "scrap-alert")) return null
                return (
                  <ChatMessage
                    badges={(showBadges ?? true) ? awards : []}
                    emojiPacks={allEmojiPacks}
                    streamer={host}
                    ev={a}
                    key={a.id}
                  />
                )
              }
              case LIVE_STREAM_RAID: {
                return <ChatRaid ev={a} link={link} key={a.id} autoRaid={autoRaid} />
              }
              case LIVE_STREAM_CLIP: {
                return <ChatClip ev={a} key={a.id} />
              }
              case EventKind.ZapReceipt: {
                const zap = reactions.zaps.find(b => b.id === a.id && b.receiver === host)
                if (zap) {
                  return <ChatZap zap={zap} key={a.id} />
                }
                break
              }
              case LIVE_STREAM_SCRAPS: {
                // (txid, vout) duplicates were already dropped in parseScrapReceipts
                const scrap = scrapReceipts.get(a.id)
                if (!scrap) return null
                return <ScrapAlert receipt={scrap} key={a.id} />
              }
            }
          }

          const mapped = mapper()
          if (!mapped) return null
          return (
            <Fragment key={`${a.kind}-${a.id || a.created_at}`}>
              {showDateSeparator && <div className="text-center text-xs text-layer-4">{prevDate}</div>}
              {mapped}
            </Fragment>
          )
        })}
        {feed.length === 0 && <Spinner />}
      </div>
      {(canWrite ?? true) && (
        <div className={classNames("flex gap-2 border-t border-layer-3 py-3", { "px-4": showHeader })}>
          {login ? (
            <WriteMessage emojiPacks={allEmojiPacks} link={link} relays={relays} />
          ) : (
            <p className="text-sm text-layer-4">
              <FormattedMessage defaultMessage="Log in to chat." />
            </p>
          )}
        </div>
      )}
    </div>
  )
}

const BIG_ZAP_THRESHOLD = 50_000

export function ChatZap({ zap }: { zap: ParsedZap }) {
  if (!zap.valid) {
    return null
  }
  const isBig = zap.amount >= BIG_ZAP_THRESHOLD

  return (
    <div
      className={classNames(
        "overflow-wrap rounded-xl border px-3 py-2",
        isBig ? "border-primary bg-primary/15" : "border-primary/30 bg-primary/5",
      )}
    >
      <div className="flex gap-2 items-center justify-between">
        <Profile
          pubkey={zap.anonZap ? "anon" : (zap.sender ?? "")}
          options={{
            showAvatar: !zap.anonZap,
          }}
          className="min-w-0 truncate"
        />
        <span className="flex items-center gap-1 text-primary font-semibold tabular-nums shrink-0">
          <Icon name="zap-filled" size={14} />
          <FormattedMessage defaultMessage="{amount} sats" values={{ amount: formatZapAmount(zap.amount) }} />
        </span>
      </div>
      {zap.content && (
        <div className="text-sm text-layer-5 mt-1">
          <Text content={zap.content} tags={[]} />
        </div>
      )}
    </div>
  )
}

const handledRaids = new Set<string>()

export function ChatRaid({ link, ev, autoRaid }: { link: NostrLink; ev: TaggedNostrEvent; autoRaid?: boolean }) {
  const from = ev.tags.find(a => a[0] === "a" && a[3] === "root")
  const to = ev.tags.find(a => a[0] === "a" && a[3] === "mention")
  const isRaiding = link.toEventTag()?.at(1) === from?.at(1)
  const otherTag = isRaiding ? to : from
  if (!otherTag) return null
  return <ChatRaidInner link={link} ev={ev} autoRaid={autoRaid} isRaiding={isRaiding} otherTag={otherTag} />
}

function ChatRaidInner({
  link,
  ev,
  autoRaid,
  isRaiding,
  otherTag,
}: {
  link: NostrLink
  ev: TaggedNostrEvent
  autoRaid?: boolean
  isRaiding: boolean
  otherTag: Array<string>
}) {
  const navigate = useNavigate()
  const otherLink = useMemo(() => NostrLink.fromTag(otherTag), [otherTag[1]])
  const otherEvent = useEventFeed(otherLink)
  const otherProfile = useUserProfile(otherEvent ? getHost(otherEvent) : undefined)

  useEffect(() => {
    if (!isRaiding || !(autoRaid ?? true) || otherLink.id === link.id) return
    if (Math.abs(unixNow() - ev.created_at) >= 60 || handledRaids.has(ev.id)) return
    handledRaids.add(ev.id)
    navigate(`/${otherLink.encode()}`)
  }, [isRaiding, autoRaid, otherLink, ev.id])

  if (isRaiding) {
    return (
      <Link
        to={`/${otherLink.encode()}`}
        className="px-3 py-2 text-center rounded-xl border border-signal/40 bg-signal/10 font-semibold"
      >
        <FormattedMessage
          defaultMessage="Raiding {name}"
          id="j/jueq"
          values={{
            name: otherProfile?.name,
          }}
        />
      </Link>
    )
  }
  return (
    <div className="px-3 py-2 text-center rounded-xl border border-signal/40 bg-signal/10 font-semibold">
      <FormattedMessage
        defaultMessage="Raid from {name}"
        id="69hmpj"
        values={{
          name: otherProfile?.name,
        }}
      />
    </div>
  )
}

function ChatClip({ ev }: { ev: TaggedNostrEvent }) {
  const profile = useUserProfile(ev.pubkey)
  const rTag = safeMediaUrl(findTag(ev, "r"))
  const title = findTag(ev, "title")
  return (
    <div className="px-3 py-2 rounded-xl border border-layer-3 bg-layer-2 flex flex-col gap-2">
      <div className="font-semibold">
        <FormattedMessage
          defaultMessage="{name} created a clip"
          id="BD0vyn"
          values={{
            name: profile?.name,
          }}
        />
      </div>
      <div>{title}</div>
      {rTag && <video src={rTag} controls playsInline={true} muted={true} />}
    </div>
  )
}
