import {
  MediaController,
  MediaControlBar,
  MediaTimeRange,
  MediaTimeDisplay,
  MediaVolumeRange,
  MediaPlayButton,
  MediaMuteButton,
  MediaPipButton,
  MediaPlaybackRateButton,
} from "media-chrome/react"
import { MediaPlayerSizeButtonReact } from "@/element/video/video-size-button"
import { FullscreenButton } from "@/element/fullscreen-button"
import useImgProxy from "@/hooks/img-proxy"
import { safeMediaUrl } from "@/utils"
import { useMediaQuery } from "usehooks-ts"
import { useVideoPlayerContext } from "./context"

export default function VideoPlayer({
  showPip,
  showWideMode,
  loop,
}: {
  showPip?: boolean
  showWideMode?: boolean
  loop?: boolean
}) {
  const isDesktop = useMediaQuery("(min-width: 1280px)", { initializeWithValue: false })
  const ctx = useVideoPlayerContext()

  const ar = ctx.video?.bestAspectRatio() ?? 10 / 16
  const { proxy } = useImgProxy()
  const poster = safeMediaUrl(ctx.video?.bestPoster()?.url)
  return (
    <MediaController className="min-w-0 w-full" defaultStreamType="on-demand">
      <video
        className="max-h-[80dvh]"
        style={{
          aspectRatio: ar,
        }}
        slot="media"
        autoPlay={true}
        controls={false}
        loop={loop}
        poster={proxy(poster ?? "")}
      >
        {ctx.video?.sources().map(a => (
          <source key={a.url} src={a.url} type={a.mimeType} />
        ))}
        <track kind="captions" />
      </video>
      <MediaControlBar>
        <MediaPlayButton />
        <MediaPlaybackRateButton />
        <MediaTimeRange />
        <MediaTimeDisplay showDuration></MediaTimeDisplay>
        <MediaMuteButton />
        <MediaVolumeRange />
        {(showPip ?? true) && <MediaPipButton />}
        <FullscreenButton />
        {isDesktop && (showWideMode ?? true) && (
          <MediaPlayerSizeButtonReact
            onClick={() =>
              ctx.update(c => ({
                ...c,
                widePlayer: !c.widePlayer,
              }))
            }
          />
        )}
      </MediaControlBar>
    </MediaController>
  )
}
