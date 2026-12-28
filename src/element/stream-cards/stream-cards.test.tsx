import "@/test/dom"
import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { act } from "react"
import { createRoot } from "react-dom/client"
import * as reactIntl from "react-intl"
import { PrivateKeySigner, type NostrEvent, type RequestBuilder } from "@snort/system"
import { SnortContext } from "@snort/system-react"
import * as cardsHook from "@/hooks/cards"
import { CARD, USER_CARDS } from "@/const"
import { Login } from "@/login"

const cardsReal = { ...cardsHook }
const reactIntlReal = { ...reactIntl }
let loaded: Array<NostrEvent> = []
mock.module("@/hooks/cards", () => ({ ...cardsReal, useCards: () => loaded }))
const message = ({ defaultMessage }: { defaultMessage: string }) => defaultMessage
mock.module("react-intl", () => ({
  FormattedMessage: message,
  useIntl: () => ({ formatMessage: message }),
}))
const { StreamCards } = await import(".")

const key = "1".repeat(64)
const pubkey = new PrivateKeySigner(key).getPubKey()
const address = (d: string) => `${CARD}:${pubkey}:${d}`
const listTags = (...d: Array<string>) => d.map(a => ["a", address(a)])
const card = (d: string) =>
  ({ id: d.repeat(64), sig: "", pubkey, kind: CARD, created_at: 1, content: "", tags: [["d", d]] }) as NostrEvent
const list = (...d: Array<string>) =>
  ({
    id: "f".repeat(64),
    sig: "",
    pubkey,
    kind: USER_CARDS,
    created_at: 100,
    content: "",
    tags: listTags(...d),
  }) as NostrEvent

const globalReal = (globalThis as { global?: unknown }).global
let unmount = () => {}
afterEach(() => {
  unmount()
  Login.logout()
})
afterAll(() => {
  mock.module("@/hooks/cards", () => cardsReal)
  mock.module("react-intl", () => reactIntlReal)
})

async function settle() {
  await act(async () => {
    await new Promise(r => setTimeout(r, 20))
  })
}

function buttons(label: string) {
  return [...document.querySelectorAll("button")].filter(b => b.textContent === label)
}

async function click(el: Element | undefined | null) {
  if (!el) throw new Error(`missing element in ${document.body.textContent}`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  await settle()
}

async function openEditor(onRelay: Array<NostrEvent>, shown: Array<NostrEvent>) {
  Object.assign(globalThis, { global: {} })
  Login.loginWithPrivateKey(key)
  loaded = shown
  const sent: Array<NostrEvent> = []
  const answer = async (rb: RequestBuilder) =>
    rb
      .buildRaw()
      .flatMap(f => onRelay.filter(e => f.kinds?.some(k => k === e.kind) && f.authors?.some(a => a === e.pubkey)))
  const broadcast = async (ev: NostrEvent) => {
    sent.push(ev)
    return []
  }
  const system = { pool: new Map(), Fetch: answer, BroadcastEvent: broadcast }
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <SnortContext.Provider value={system as never}>
        <StreamCards host={pubkey} />
      </SnortContext.Provider>,
    )
  })
  unmount = () => {
    act(() => root.unmount())
    document.body.innerHTML = ""
    Object.assign(globalThis, { global: globalReal })
    unmount = () => {}
  }
  await click(host.querySelector(".text-xl svg"))
  return { sent, host }
}

async function addCard(host: HTMLElement) {
  await click(host.querySelector(".grid > button"))
  await click(buttons("Add Card").at(0) ?? buttons("Save").at(0))
}

async function deleteFirstCard() {
  await click(buttons("Edit").at(0))
  await click(buttons("Delete").at(0))
}

async function dragFirstOntoSecond(host: HTMLElement) {
  const [first, second] = [...host.querySelectorAll('.grid [draggable="true"]')]
  const data = new Map<string, string>()
  const dataTransfer = {
    types: [],
    dropEffect: "move",
    effectAllowed: "all",
    setData: (k: string, v: string) => data.set(k, v),
    getData: (k: string) => data.get(k),
    setDragImage: () => {},
  }
  const fire = async (el: Element, type: string) => {
    const ev = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(ev, { dataTransfer, clientX: 0, clientY: 0 })
    await act(async () => {
      el.dispatchEvent(ev)
    })
    await settle()
  }
  const target = second.firstElementChild ?? second
  await fire(first, "dragstart")
  await fire(target, "dragenter")
  await fire(target, "dragover")
  await fire(target, "drop")
  await fire(first, "dragend")
}

const published = (sent: Array<NostrEvent>) => sent.filter(e => e.kind === USER_CARDS).map(e => e.tags)

test("adding a card before the list has loaded keeps the old cards", async () => {
  const { sent, host } = await openEditor([list("a", "b")], [])
  await addCard(host)
  const added = sent.find(e => e.kind === CARD)
  const d = added?.tags.find(t => t[0] === "d")?.[1] ?? "missing"
  expect(published(sent)).toEqual([listTags("a", "b", d)])
})

test("adding a card with no list found publishes nothing until confirmed", async () => {
  const { sent, host } = await openEditor([], [])
  await addCard(host)
  expect(sent).toEqual([])
  await click(buttons("Create list").at(0))
  expect(sent.map(e => e.kind)).toEqual([CARD, USER_CARDS])
  expect(published(sent)[0]).toHaveLength(1)
})

test("deleting a card keeps cards that have not loaded", async () => {
  const { sent } = await openEditor([list("a", "b")], [card("a")])
  await deleteFirstCard()
  expect(published(sent)).toEqual([listTags("b")])
})

test("deleting a card with no list found publishes nothing", async () => {
  const { sent } = await openEditor([], [card("a")])
  await deleteFirstCard()
  expect(sent).toEqual([])
  expect(buttons("Create list")).toHaveLength(1)
})

test("reordering cards keeps cards that have not loaded", async () => {
  const { sent, host } = await openEditor([list("a", "b", "c")], [card("a"), card("b")])
  await dragFirstOntoSecond(host)
  expect(published(sent)).toEqual([listTags("b", "a", "c")])
})

test("reordering cards with no list found publishes nothing", async () => {
  const { sent, host } = await openEditor([], [card("a"), card("b")])
  await dragFirstOntoSecond(host)
  expect(sent).toEqual([])
  expect(buttons("Create list")).toHaveLength(1)
})

test("confirming a delete with no list found publishes the shown cards without it", async () => {
  const { sent } = await openEditor([], [card("a"), card("b")])
  await deleteFirstCard()
  await click(buttons("Create list").at(0))
  expect(published(sent)).toEqual([listTags("b")])
})

test("cancelling the new list publishes nothing", async () => {
  const { sent, host } = await openEditor([], [])
  await addCard(host)
  await click(buttons("Cancel").at(-1))
  expect(buttons("Create list")).toEqual([])
  expect(sent).toEqual([])
})

test("a change keeps the other tags and content of the list", async () => {
  const other = ["t", "kept"]
  const existing = { ...list("a", "b"), content: "note", tags: [other, ...listTags("a", "b")] }
  const { sent } = await openEditor([existing], [card("a"), card("b")])
  await deleteFirstCard()
  expect(published(sent)).toEqual([[other, ...listTags("b")]])
  expect(sent[0].content).toBe("note")
  expect(sent[0].created_at).toBeGreaterThan(existing.created_at)
})

test("no card component builds the card list from what it has loaded", async () => {
  const builders: Array<string> = []
  for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan(`${import.meta.dir}/..`)) {
    if (file.includes(".test.")) continue
    const source = await Bun.file(`${import.meta.dir}/../${file}`).text()
    if (/kind\(USER_CARDS\)/.test(source)) builders.push(file)
  }
  expect(builders).toEqual([])
})
