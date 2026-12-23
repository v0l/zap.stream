import "@/test/dom"
import { afterEach, expect, test } from "bun:test"
import { act } from "react"
import { createRoot } from "react-dom/client"

import { FullscreenButton } from "./fullscreen-button"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const originalDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "fullscreenEnabled")

function stubFullscreenEnabled(value: boolean) {
  Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value })
}

afterEach(() => {
  delete (document as { fullscreenEnabled?: boolean }).fullscreenEnabled
  // restore the prototype getter deleted by a prior delete on the instance
  if (originalDescriptor && !("fullscreenEnabled" in Document.prototype)) {
    Object.defineProperty(Document.prototype, "fullscreenEnabled", originalDescriptor)
  }
})

function render() {
  const el = document.createElement("div")
  const root = createRoot(el)
  act(() => root.render(<FullscreenButton />))
  return {
    button: el.querySelector("media-fullscreen-button"),
    unmount: () =>
      act(() => {
        root.unmount()
      }),
  }
}

test("the button renders when the Fullscreen API is available", () => {
  stubFullscreenEnabled(true)
  const { button, unmount } = render()
  expect(button).not.toBeNull()
  unmount()
})

test("the button is hidden when fullscreen is blocked, e.g. an embed without allow=fullscreen", () => {
  stubFullscreenEnabled(false)
  const { button, unmount } = render()
  expect(button).toBeNull()
  unmount()
})
