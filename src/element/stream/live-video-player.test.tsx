import "@/test/dom"
import { expect, test } from "bun:test"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { NostrLink } from "@snort/system"
import { NostrPrefix } from "@snort/shared"

import LiveVideoPlayer from "./live-video-player"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const link = new NostrLink(NostrPrefix.Address, "fs-test", 30311, "a".repeat(64))

function render(props: Record<string, unknown>) {
  const el = document.createElement("div")
  const root = createRoot(el)
  act(() => root.render(<LiveVideoPlayer link={link} {...props} />))
  return {
    controller: el.querySelector("media-controller"),
    media: el.querySelector("[slot='media']"),
    unmount: () =>
      act(() => {
        root.unmount()
      }),
  }
}

test("the page's sizing classes stay on the controller and off the media element", () => {
  const { controller, media, unmount } = render({
    className: "max-h-[72dvh] aspect-video w-full",
    stream: undefined, // mp4 fallback branch
  })
  expect(controller?.className).toContain("max-h-[72dvh]")
  expect(controller?.className).toContain("aspect-video")
  // a max-height on the inner element would survive the browser's fullscreen
  // stylesheet (which only frees the controller) and clamp fullscreen video
  expect(media?.className ?? "").not.toContain("max-h-")
  unmount()
})

test("muted and other media props still reach the media element", () => {
  const { media, unmount } = render({ muted: true, id: "fs-player" })
  expect(media?.id).toBe("fs-player")
  expect(media?.hasAttribute("muted")).toBe(true)
  unmount()
})
