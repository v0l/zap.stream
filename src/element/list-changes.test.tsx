import "@/test/dom"
import { afterEach, expect, test } from "bun:test"
import { act, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { EventKind, PrivateKeySigner, UserState, type NostrEvent } from "@snort/system"
import { SnortContext } from "@snort/system-react"

import { stubReactIntl } from "@/test/intl"
import { localSystem, signedEvent } from "@/test/relay"

stubReactIntl()

const { Login } = await import("@/login")
const { MuteButton } = await import("./mute-button")
const { EmojiPack } = await import("./emoji-pack")
const { FollowButton } = await import("./follow-button")
const { ServerList } = await import("./upload/server-list")

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const key = "1".repeat(64)
const signer = new PrivateKeySigner(key)
const me = signer.getPubKey()
const alice = "a".repeat(64)
const bob = "b".repeat(64)

let cleanup: Array<() => void> = []

afterEach(() => {
  for (const c of cleanup.reverse()) c()
  cleanup = []
  Login.logout()
})

const sleep = (ms: number) => act(() => new Promise<void>(r => setTimeout(r, ms)))

async function until(done: () => unknown) {
  for (let i = 0; i < 100 && !done(); i++) await sleep(20)
  expect(done()).toBeTruthy()
}

async function state(system: Parameters<UserState<never>["init"]>[1]) {
  const current = Login.snapshot()?.state
  if (!current) throw new Error("not logged in")
  await current.init(signer, system)
  return current
}

async function render(node: ReactNode, events: Array<NostrEvent> = []) {
  const world = await localSystem(events)
  Login.loginWithPrivateKey(key)
  await state(world.system)
  const el = document.createElement("div")
  document.body.appendChild(el)
  const root = createRoot(el)
  act(() => root.render(<SnortContext value={world.system}>{node}</SnortContext>))
  cleanup.push(world.close, () => {
    act(() => root.unmount())
    el.remove()
  })
  return world
}

function label(b: HTMLButtonElement) {
  return b.textContent?.replace(b.querySelector("title")?.textContent ?? "", "").trim()
}

function button(text: string) {
  return [...document.querySelectorAll("button")].find(b => !b.disabled && label(b) === text)
}

async function click(text: string) {
  await until(() => button(text))
  await act(async () => button(text)?.click())
}

const privateTags = async (ev: NostrEvent) => JSON.parse(await signer.nip44Decrypt(ev.content, me))

async function muteList(tags: Array<Array<string>>, publicTags: Array<Array<string>> = []) {
  return signedEvent(signer, EventKind.MuteList, publicTags, await signer.nip44Encrypt(JSON.stringify(tags), me))
}

test("mute and unmute are published once and keep the rest of the list", async () => {
  const world = await render(<MuteButton pubkey={bob} />, [await muteList([["p", alice]], [["t", "spam"]])])
  await click("Mute")
  await until(() => button("Unmute"))
  expect(world.relay.received.length).toBe(1)
  expect(world.relay.received[0].tags).toEqual([["t", "spam"]])
  expect(await privateTags(world.relay.received[0])).toEqual([
    ["p", alice],
    ["p", bob],
  ])

  await click("Unmute")
  await until(() => button("Mute"))
  expect(world.relay.received.length).toBe(2)
  expect(await privateTags(world.relay.received[1])).toEqual([["p", alice]])
})

test("a mute list that cannot be read is not published over", async () => {
  const unreadable = await signedEvent(signer, EventKind.MuteList, [], "not-a-nip44-payload")
  const world = await render(<MuteButton pubkey={bob} />, [unreadable])
  await click("Mute")
  await until(() => document.body.textContent?.includes("nothing was changed"))
  expect(world.relay.received).toEqual([])
})

test("a missing mute list is only created after confirming", async () => {
  const world = await render(<MuteButton pubkey={bob} />)
  await click("Mute")
  await until(() => button("Create list"))
  expect(world.relay.received).toEqual([])

  await click("Create list")
  await until(() => button("Unmute"))
  expect(world.relay.received.length).toBe(1)
  expect(await privateTags(world.relay.received[0])).toEqual([["p", bob]])
})

test("follow and unfollow are published and shown", async () => {
  const world = await render(<FollowButton pubkey={bob} />, [
    await signedEvent(signer, EventKind.ContactList, [["p", alice]]),
  ])
  const contacts = () => world.relay.received.filter(e => e.kind === EventKind.ContactList).map(e => e.tags)
  await click("Follow")
  await until(() => button("Unfollow"))
  expect(contacts()).toEqual([
    [
      ["p", alice],
      ["p", bob],
    ],
  ])

  await click("Unfollow")
  await until(() => button("Follow"))
  expect(contacts()[1]).toEqual([["p", alice]])
})

test("media servers are published as public tags and can be removed", async () => {
  const first = "https://one.example"
  const world = await render(<ServerList />, [
    await signedEvent(signer, EventKind.BlossomServerList, [["server", first]]),
  ])
  await click("Add")
  await until(() => world.relay.received.length === 1)
  expect(world.relay.received[0].tags).toEqual([
    ["server", first],
    ["server", "https://nostr.download/"],
  ])
  await until(() => document.body.textContent?.includes(first))

  await act(async () => document.querySelector<HTMLButtonElement>("button")?.click())
  await until(() => world.relay.received.length === 2)
  expect(world.relay.received[1].tags).toEqual([["server", "https://nostr.download/"]])
  await until(() => !document.body.textContent?.includes(first))
})

test("adding an emoji pack publishes it in the public tags", async () => {
  const pack = await signedEvent(new PrivateKeySigner("2".repeat(64)), EventKind.EmojiSet, [["d", "cats"]])
  const other = ["a", `${EventKind.EmojiSet}:${alice}:dogs`]
  const world = await render(<EmojiPack ev={pack} />, [await signedEvent(signer, EventKind.EmojisList, [other])])
  await click("Add")
  await until(() => world.relay.received.length === 1)
  expect(world.relay.received[0].content).toBe("")
  expect(world.relay.received[0].tags.map(t => t.slice(0, 2))).toEqual([
    other,
    ["a", `${EventKind.EmojiSet}:${pack.pubkey}:cats`],
  ])
})

test("the media server list is read back after a reload", async () => {
  const event = await signedEvent(signer, EventKind.BlossomServerList, [["server", "https://one.example/"]])
  const world = await localSystem([event])
  cleanup.push(world.close)
  Login.loginWithPrivateKey(key)
  const loaded = await state(world.system)
  expect(UserState.isInstance(loaded)).toBe(true)
  expect(loaded.getList(EventKind.BlossomServerList).map(a => a.toEventTag())).toEqual(event.tags)
})

test("no list change is only queued in the login state", async () => {
  const queued =
    /\.(addToList|removeFromList|saveList|saveAll|saveContacts)\(|state\??\.(mute|unmute|follow|unfollow)\(|state\??\.muted\b/
  const found: Array<string> = []
  for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan("src")) {
    if (file !== "login.ts" && !file.includes(".test.") && queued.test(await Bun.file(`src/${file}`).text()))
      found.push(file)
  }
  expect(found).toEqual([])
})
