import { MediaFullscreenButton } from "media-chrome/react"
import { useState } from "react"

export function FullscreenButton() {
  const [available] = useState(() => (typeof document === "undefined" ? true : document.fullscreenEnabled))
  if (!available) return null
  return <MediaFullscreenButton />
}
