import { useCurrentStreamFeed } from "@/hooks/current-stream-feed"
import { getHost } from "@/utils"
import { type NostrLink, RequestBuilder, type TaggedNostrEvent } from "@snort/system"
import { useRequestBuilder } from "@snort/system-react"
import { FormattedMessage } from "react-intl"

import { useMemo } from "react"
import classNames from "classnames"
import { VideoTile } from "@/element/video/video-tile"
import { pickMoreVideos } from "@/element/video/video-list"
import { useFollows, useMutedPubkeys } from "@/hooks/login"
import { OLD_VIDEO_KIND, VIDEO_KIND } from "@/const"
import { VideoPlayerContextProvider, useVideoPlayerContext } from "@/element/video/context"
import VideoPlayer from "@/element/video/player"
import { VideoInfo } from "@/element/video-info"

export function VideoPage({ link, evPreload }: { link: NostrLink; evPreload?: TaggedNostrEvent }) {
  const ev = useCurrentStreamFeed(link, true, evPreload)

  if (!ev) return
  return (
    <VideoPlayerContextProvider event={ev}>
      <VideoPageInner ev={ev} />
    </VideoPlayerContextProvider>
  )
}

function VideoPageInner({ ev }: { ev: TaggedNostrEvent }) {
  const ctx = useVideoPlayerContext()

  return (
    <div
      className={classNames("xl:p-4 grow xl:grid xl:gap-2 xl:grid-cols-[minmax(0,1fr)_450px]", {
        "xl:w-full xl:max-w-[1600px] mx-auto": !ctx.widePlayer,
      })}
    >
      <div
        className={classNames("min-w-0 w-full max-h-[80dvh] aspect-video mx-auto bg-black", {
          "col-span-2": ctx.widePlayer,
        })}
      >
        <VideoPlayer />
      </div>
      {/* VIDEO INFO & COMMENTS */}
      <VideoInfo showComments={true} />
      <div
        className={classNames("p-2 col-start-2", {
          "row-start-1 row-span-3": !ctx.widePlayer,
          "row-start-2": ctx.widePlayer,
        })}
      >
        <UpNext ev={ev} />
      </div>
    </div>
  )
}

function UpNext({ ev }: { ev: TaggedNostrEvent }) {
  const host = getHost(ev)
  const follows = useFollows()
  const muted = useMutedPubkeys()

  const rb = useMemo(() => {
    const rb = new RequestBuilder(`more-videos:${host}`)
    const kinds = [VIDEO_KIND, OLD_VIDEO_KIND]
    rb.withFilter().kinds(kinds).authors([host]).limit(20)
    if (follows.size > 0) {
      rb.withFilter()
        .kinds(kinds)
        .authors([...follows])
        .limit(50)
    }
    rb.withFilter().kinds(kinds).limit(100)
    return rb
  }, [host, follows])

  const videos = useRequestBuilder(rb)
  const picked = pickMoreVideos(videos, { current: ev, follows, muted })

  return (
    <div className="flex flex-col gap-2">
      <h3>
        <FormattedMessage defaultMessage="More Videos" />
      </h3>
      {picked.map(({ ev, sameChannel }) => (
        <VideoTile
          ev={ev}
          key={ev.id}
          style="list"
          className="h-[100px]"
          showAvatar={false}
          badge={sameChannel && <FormattedMessage defaultMessage="Same channel" />}
        />
      ))}
    </div>
  )
}
