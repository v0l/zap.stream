import "@/test/dom"
import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { MemoryRouter } from "react-router"
import { PrivateKeySigner, type NostrEvent } from "@snort/system"
import { SnortContext } from "@snort/system-react"
import * as cardsHook from "@/hooks/cards"
import { CARD, USER_CARDS } from "@/const"
import { stubReactIntl } from "@/test/intl"
import { localSystem, signedEvent } from "@/test/relay"

stubReactIntl()
const cardsReal = { ...cardsHook }
let loaded: Array<NostrEvent> = []
mock.module("@/hooks/cards", () => ({ ...cardsReal, useCards: () => loaded }))
const { Login } = await import("@/login")
const { StreamCards } = await import(".")

const key = "1".repeat(64)
const signer = new PrivateKeySigner(key)
const pubkey = signer.getPubKey()
const address = (d: string) => `${CARD}:${pubkey}:${d}`
const listTags = (...d: Array<string>) => d.map(a => ["a", address(a)])
const card = (d: string) => signedEvent(signer, CARD, [["d", d]])
const list = (...d: Array<string>) => signedEvent(signer, USER_CARDS, listTags(...d))

const globalReal = (globalThis as { global?: unknown }).global
let unmount = () => {}
afterEach(() => {
  unmount()
  Login.logout()
})
afterAll(() => {
  mock.module("@/hooks/cards", () => cardsReal)
})

async function settle() {
  await act(async () => {
    await new Promise(r => setTimeout(r, 20))
  })
}

async function until(done: () => unknown) {
  for (let i = 0; i < 100 && !done(); i++) await settle()
  expect(done()).toBeTruthy()
}

function buttons(label: string) {
  return [...document.querySelectorAll("button")].filter(b => b.textContent === label)
}

const asked = () => until(() => buttons("Create list").length === 1)

async function click(el: Element | undefined | null) {
  if (!el) throw new Error(`missing element in ${document.body.textContent}`)
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  await settle()
}

async function openEditor(onRelay: Array<NostrEvent>, shown: Array<NostrEvent>) {
  Object.assign(globalThis, { global: {} })
  const world = await localSystem(onRelay)
  Login.loginWithPrivateKey(key)
  loaded = shown
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <MemoryRouter>
        <SnortContext value={world.system}>
          <StreamCards host={pubkey} />
        </SnortContext>
      </MemoryRouter>,
    )
  })
  unmount = () => {
    act(() => root.unmount())
    world.close()
    document.body.innerHTML = ""
    Object.assign(globalThis, { global: globalReal })
    unmount = () => {}
  }
  await click(host.querySelector(".text-xl svg"))
  return { sent: world.relay.received, host }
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
  const { sent, host } = await openEditor([await list("a", "b")], [])
  await addCard(host)
  await until(() => published(sent).length)
  const added = sent.find(e => e.kind === CARD)
  const d = added?.tags.find(t => t[0] === "d")?.[1] ?? "missing"
  expect(published(sent)).toEqual([listTags("a", "b", d)])
})

test("adding a card with no list found publishes nothing until confirmed", async () => {
  const { sent, host } = await openEditor([], [])
  await addCard(host)
  await asked()
  expect(sent).toEqual([])
  await click(buttons("Create list").at(0))
  await until(() => published(sent).length)
  expect(sent.map(e => e.kind)).toEqual([CARD, USER_CARDS])
  expect(published(sent)[0]).toHaveLength(1)
})

test("deleting a card keeps cards that have not loaded", async () => {
  const { sent } = await openEditor([await list("a", "b")], [await card("a")])
  await deleteFirstCard()
  await until(() => published(sent).length)
  expect(published(sent)).toEqual([listTags("b")])
})

test("deleting a card with no list found publishes nothing", async () => {
  const { sent } = await openEditor([], [await card("a")])
  await deleteFirstCard()
  await asked()
  expect(sent).toEqual([])
})

test("reordering cards keeps cards that have not loaded", async () => {
  const { sent, host } = await openEditor([await list("a", "b", "c")], [await card("a"), await card("b")])
  await dragFirstOntoSecond(host)
  await until(() => published(sent).length)
  expect(published(sent)).toEqual([listTags("b", "a", "c")])
})

test("reordering cards with no list found publishes nothing", async () => {
  const { sent, host } = await openEditor([], [await card("a"), await card("b")])
  await dragFirstOntoSecond(host)
  await asked()
  expect(sent).toEqual([])
})

test("confirming a delete with no list found publishes the shown cards without it", async () => {
  const { sent } = await openEditor([], [await card("a"), await card("b")])
  await deleteFirstCard()
  await asked()
  await click(buttons("Create list").at(0))
  await until(() => published(sent).length)
  expect(published(sent)).toEqual([listTags("b")])
})

test("cancelling the new list publishes nothing", async () => {
  const { sent, host } = await openEditor([], [])
  await addCard(host)
  await asked()
  await click(buttons("Cancel").at(-1))
  expect(buttons("Create list")).toEqual([])
  expect(sent).toEqual([])
})

test("a change keeps the other tags and content of the list", async () => {
  const other = ["t", "kept"]
  const existing = await signedEvent(signer, USER_CARDS, [other, ...listTags("a", "b")], "note")
  const { sent } = await openEditor([existing], [await card("a"), await card("b")])
  await deleteFirstCard()
  await until(() => published(sent).length)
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
