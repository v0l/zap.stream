import "@/test/dom"
import { expect, test } from "bun:test"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { IntlProvider } from "react-intl"

import type { ScrapReceipt } from "@/hooks/scraps"
import { scrapExplorerUrl } from "@/hooks/scraps"
import type { SystemInterface } from "@snort/system"
import { NostrLink } from "@snort/system"
import { hexToBech32, unixNow } from "@snort/shared"
import { SnortContext } from "@snort/system-react"

import { ScrapAlertItem, alertableScraps, useScrapQueue } from "./scraps"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const noProfiles = {
  profileLoader: {
    cache: { subscribe: () => () => {}, getFromCache: () => undefined },
    TrackKeys: () => {},
    UntrackKeys: () => {},
  },
} as unknown as SystemInterface

const SENDER = "f6a25b87f7e7bec9a691e37851b1b57a7b49fa00bb431280303002a3ebca4891"
const TXID = "11".repeat(32)

function scrap(id: string, createdAt: number, sender = SENDER): ScrapReceipt {
  return { id, senderPubkey: sender, createdAt, amountGrains: 25000, txid: TXID, vout: 0, memo: "gm stream" }
}

function render(item: ScrapReceipt) {
  const el = document.createElement("div")
  const root = createRoot(el)
  act(() =>
    root.render(
      // the real provider with the default messages; react-intl is not mocked,
      // so this file renders the same whichever test file ran before it
      <IntlProvider locale="en" defaultLocale="en">
        <SnortContext value={noProfiles}>
          <ScrapAlertItem item={item} />
        </SnortContext>
      </IntlProvider>,
    ),
  )
  const text = el.textContent ?? ""
  const link = el.querySelector("a")
  const shown = { href: link?.getAttribute("href"), rel: link?.getAttribute("rel"), target: link?.getAttribute("target") }
  act(() => root.unmount())
  return { text, shown }
}

test("shows the sender, amount, unverified label, memo and a link to the transaction", () => {
  const { text, shown } = render(scrap("s1", 0))
  // a sender with no profile is shown as the short npub
  expect(text).toContain(hexToBech32("npub", SENDER).slice(0, 12))
  expect(text).toContain("Incoming scrap")
  expect(text).toContain("unverified")
  expect(text).toContain("scrapped 25k grains")
  expect(text).toContain("gm stream")
  expect(shown).toEqual({ href: scrapExplorerUrl(TXID), rel: "noreferrer", target: "_blank" })
})

test("an empty memo leaves out the message line", () => {
  const { text } = render({ ...scrap("s1", 0), memo: "" })
  expect(text).toContain("25k grains")
  expect(text).not.toContain("gm stream")
})

test("scraps from muted senders do not alert", () => {
  const muted = "a".repeat(64)
  const fan = "b".repeat(64)
  const scraps = [scrap("m", 0, muted), scrap("f", 1, fan)]
  expect(alertableScraps(scraps, [NostrLink.publicKey(muted)]).map(s => s.senderPubkey)).toEqual([fan])
})

const ShowFor = 20
const shown: Array<string> = []

function Probe({ scraps }: { scraps: Array<ScrapReceipt> }) {
  const current = useScrapQueue(scraps, ShowFor)
  if (current && shown.at(-1) !== current.id) shown.push(current.id)
  return null
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise(r => setTimeout(r, ms))
  })
}

test("shows each scrap once, oldest first, and nothing already seen before the overlay loaded", async () => {
  shown.length = 0
  const now = unixNow() + 1
  const root = createRoot(document.createElement("div"))
  act(() => root.render(<Probe scraps={[scrap("newest", now + 1), scrap("first", now)]} />))
  await wait(ShowFor * 1.5)
  // a receipt from before the overlay loaded does not replay
  act(() => root.render(<Probe scraps={[scrap("newest", now + 1), scrap("first", now), scrap("late", now - 1)]} />))
  await wait(ShowFor * 5)
  expect(shown).toEqual(["first", "newest", "late"])
  act(() => root.unmount())
})
