/* eslint-disable @typescript-eslint/ban-ts-comment */
import { type CSSProperties, type HTMLProps, type Ref, Suspense, lazy, useEffect, useRef, useState } from "react"
import classNames from "classnames"
import {
  MediaControlBar,
  MediaController,
  MediaMuteButton,
  MediaPipButton,
  MediaPlayButton,
  MediaTimeRange,
  MediaVolumeRange,
  MediaCastButton,
  MediaLiveButton,
  MediaPosterImage,
  MediaTimeDisplay,
  MediaPlaybackRateButton,
} from "media-chrome/react"
import { MediaRenditionMenu, MediaRenditionMenuButton } from "media-chrome/react/menu"
import HlsVideo from "hls-video-element/react"
import type { HlsVideoElement } from "hls-video-element"
import { StreamState } from "@/const"
import { safeMediaUrl } from "@/utils"
import { FullscreenButton } from "@/element/fullscreen-button"
import { parseYouTubeUrl } from "@/youtube"
import type { NostrLink } from "@snort/system"
import YouTubePlayer from "./youtube-player"
import { shouldReleasePlayer } from "./release-player"
import { playWithMutedFallback } from "./autoplay"
const Nip94Player = lazy(() => import("./n94-player"))
const MoqPlayer = lazy(() => import("./moq-player"))

type VideoPlayerProps = {
  id?: string
  title?: string
  status?: StreamState
  stream?: string
  poster?: string
  link: NostrLink
} & HTMLProps<HTMLVideoElement>

export default function LiveVideoPlayer({ title, stream, status, poster, link, ...props }: VideoPlayerProps) {
  const playerRef = useRef<HTMLVideoElement | null>(null)
  const [canCast, setCanCast] = useState(false)
  const yt = stream ? parseYouTubeUrl(stream) : undefined
  const safePoster = safeMediaUrl(poster)
  // page sizing classes (e.g. max-h-*) belong on the controller only — the
  // browser's fullscreen stylesheet frees the controller, but not the inner
  // media element, so a leaked max-height would clamp fullscreen video
  const { className, ...mediaProps } = props

  useEffect(() => {
    const remote = playerRef.current?.remote
    if (!remote) return
    let watchId: number | undefined
    remote
      .watchAvailability(setCanCast)
      .then(id => {
        watchId = id
      })
      .catch(() => setCanCast(false))
    return () => {
      if (watchId !== undefined) remote.cancelWatchAvailability(watchId).catch(() => {})
    }
  }, [stream])

  useEffect(() => {
    const el = playerRef.current
    if (!el) return
    const start = () => playWithMutedFallback(el)
    el.addEventListener("canplay", start, { once: true })
    return () => el.removeEventListener("canplay", start)
  }, [stream])

  // hls-video-element does not destroy its hls.js instance on unmount,
  // which leaves the playlist loading in the background after navigating away.
  // Clearing src triggers its internal #destroy() (recommended by upstream):
  // https://github.com/muxinc/media-elements/discussions/82
  useEffect(() => {
    const el = playerRef.current as HlsVideoElement | null
    return () => {
      queueMicrotask(() => {
        if (el && shouldReleasePlayer(el)) {
          el.src = ""
        }
      })
    }
  }, [stream])
  function innerPlayer() {
    if (stream === "n94") {
      return (
        <Suspense>
          <Nip94Player {...mediaProps} link={link} />
        </Suspense>
      )
    } else if (stream?.toLowerCase().endsWith(".m3u8")) {
      // hls video
      return (
        <HlsVideo
          id={props.id}
          className="w-full"
          slot="media"
          src={stream}
          playsInline
          // HlsVideoElement extends HTMLVideoElement; shared ref type is HTMLVideoElement
          ref={playerRef as Ref<HlsVideoElement>}
          config={{
            lowLatencyMode: true,
            // enable on demand via: localStorage.setItem("hls-debug", "true")
            debug: localStorage.getItem("hls-debug") === "true",
          }}
        />
      )
    } else if (stream?.startsWith("moq://")) {
      return (
        <Suspense>
          <MoqPlayer stream={stream} id={props.id} />
        </Suspense>
      )
    } else {
      // other video formats (e.g. mp4)
      return <video {...mediaProps} slot="media" src={stream} playsInline={true} ref={playerRef} />
    }
  }

  const titleBar = (
    <div
      slot="top-chrome"
      className="py-2 px-4 w-full text-lg font-semibold bg-gradient-to-b from-layer-0/80 to-transparent"
    >
      {title}
    </div>
  )

  // YouTube links can't be played by a <video> element or hls.js; embed them
  // in an iframe instead. Media Chrome can't drive a cross-origin iframe, so
  // the controls (and poster/PiP/cast) come from the YouTube player itself.
  if (yt) {
    return (
      <div className={classNames(props.className, "h-inherit aspect-video w-full")}>
        <div className="flex flex-col h-full w-full bg-black">
          {titleBar}
          <YouTubePlayer id={props.id} video={yt} title={title} className="flex-1 min-h-0 w-full border-0" />
        </div>
      </div>
    )
  }

  return (
    <MediaController
      className={classNames(className, "h-inherit aspect-video w-full")}
      style={
        {
          "--media-secondary-color": "color-mix(in srgb, var(--color-layer-0) 70%, transparent)",
          "--media-control-hover-background": "var(--color-layer-2)",
          "--media-range-bar-color": "var(--primary)",
        } as CSSProperties
      }
    >
      {titleBar}
      {innerPlayer()}
      <MediaRenditionMenu hidden anchor="auto" />
      {safePoster && <MediaPosterImage slot="poster" src={safePoster} />}
      <MediaControlBar>
        <MediaPlayButton />
        {status === StreamState.Live && <MediaLiveButton />}
        {status === StreamState.Ended && <MediaPlaybackRateButton />}
        <MediaTimeRange />
        {status === StreamState.Ended && <MediaTimeDisplay showDuration />}
        <MediaMuteButton />
        <MediaVolumeRange />
        {status === StreamState.Live && <MediaRenditionMenuButton />}
        <MediaPipButton />
        {canCast && <MediaCastButton />}
        <FullscreenButton />
      </MediaControlBar>
    </MediaController>
  )
}
