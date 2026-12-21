import { MediaFullscreenButton } from "media-chrome/react"
import { useState } from "react"

/**
 * media-chrome has a `mediaFullscreenUnavailable` state, but nothing sets it
 * and the button never reacts to it: when the Fullscreen API is blocked
 * (an embed iframe without allow="fullscreen"), requestFullscreen's rejection
 * is swallowed and the button silently does nothing. Hide the button instead.
 */
export function FullscreenButton() {
  const [available] = useState(() => (typeof document === "undefined" ? true : document.fullscreenEnabled))
  if (!available) return null
  return <MediaFullscreenButton />
}
