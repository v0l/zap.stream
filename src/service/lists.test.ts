import "@/test/dom"
import { expect, test } from "bun:test"
import { EventKind, PrivateKeySigner, type NostrEvent } from "@snort/system"
import { localRelay, localSystem, signedEvent } from "@/test/relay"
import { publishListChange, type ListChange } from "./lists"

const signer = new PrivateKeySigner("1".repeat(64))
const pubkey = signer.getPubKey()
const alice = "a".repeat(64)
const bob = "b".repeat(64)

async function withList(events: Array<NostrEvent>, run: (world: Awaited<ReturnType<typeof localSystem>>) => unknown) {
  const world = await localSystem(events)
  try {
    await run(world)
  } finally {
    world.close()
  }
}

const mute = (system: ListChange["system"], target: string, present = true) =>
  ({
    system,
    signer,
    pubkey,
    kind: EventKind.MuteList,
    tag: ["p", target],
    present,
    encrypted: true,
  }) satisfies ListChange

test("an edit reorders the list and keeps its content", async () => {
  const list = await signedEvent(
    signer,
    EventKind.MuteList,
    [
      ["p", alice],
      ["p", bob],
    ],
    "note",
  )
  await withList([list], async ({ system, relay }) => {
    await publishListChange({ system, signer, pubkey, kind: EventKind.MuteList, edit: tags => [...tags].reverse() })
    expect(relay.received.map(e => [e.content, e.tags])).toEqual([
      [
        "note",
        [
          ["p", bob],
          ["p", alice],
        ],
      ],
    ])
  })
})

test("events sent with a change wait for the list to be read, then go out before it", async () => {
  const first = await signedEvent(signer, EventKind.TextNote, [], "card")
  await withList([], async ({ system, relay }) => {
    const change = { ...mute(system, bob), encrypted: false, publishFirst: [first] }
    expect(await publishListChange(change)).toEqual({ status: "no-list" })
    expect(relay.received).toEqual([])
    await publishListChange({ ...change, createIfMissing: true })
    expect(relay.received.map(e => e.kind)).toEqual([EventKind.TextNote, EventKind.MuteList])
  })
})

for (const [name, encrypt] of [
  ["cannot be decrypted", async () => "not-a-nip44-payload"],
  ["is not JSON", async () => signer.nip44Encrypt("oops", pubkey)],
  ["is not a tag array", async () => signer.nip44Encrypt('{"p":"x"}', pubkey)],
] as const) {
  test(`a private list that ${name} is never published over`, async () => {
    const stored = await encrypt()
    await withList([await signedEvent(signer, EventKind.MuteList, [], stored)], async ({ system, relay }) => {
      for (const present of [true, false]) {
        const result = await publishListChange({ ...mute(system, bob, present), createIfMissing: true })
        expect(result).toEqual({ status: "unreadable" })
      }
      expect(relay.received).toEqual([])
    })
  })
}

test("a failed relay read publishes nothing", async () => {
  const failing = async () => {
    throw new Error("EOSE never received")
  }
  const sent: Array<NostrEvent> = []
  const record = async (_: string, ev: NostrEvent) => {
    sent.push(ev)
    return { ok: true }
  }
  const system = { pool: new Map(), Fetch: failing, WriteOnceToRelay: record }
  for (const createIfMissing of [false, true]) {
    const result = await publishListChange({ ...mute(system as never, bob), createIfMissing })
    expect(result).toEqual({ status: "unreadable" })
  }
  expect(sent).toEqual([])
})

test("a newer copy on the user's write relay is not replaced by an older one", async () => {
  const server = (name: string) => ["server", `https://${name}.example/`]
  const write = localRelay([await signedEvent(signer, EventKind.BlossomServerList, [server("new")], "", 2000)])
  const events = [
    await signedEvent(signer, EventKind.BlossomServerList, [server("old")]),
    await signedEvent(signer, EventKind.Relays, [["r", write.url, "write"]]),
  ]
  try {
    await withList(events, async ({ system }) => {
      await publishListChange({
        ...mute(system, bob),
        kind: EventKind.BlossomServerList,
        tag: server("added"),
        encrypted: false,
      })
      expect(write.received[0].tags).toEqual([server("new"), server("added")])
    })
  } finally {
    write.stop()
  }
})

test("changes made one after the other without waiting are all kept", async () => {
  await withList([await signedEvent(signer, EventKind.MuteList, [])], async ({ system, relay }) => {
    await Promise.all([publishListChange(mute(system, alice)), publishListChange(mute(system, bob))])
    const last = relay.received[relay.received.length - 1]
    expect(JSON.parse(await signer.nip44Decrypt(last.content, pubkey))).toEqual([
      ["p", alice],
      ["p", bob],
    ])
  })
})

test("unmuting also removes a public entry and reads a NIP-04 list", async () => {
  const content = await signer.nip4Encrypt(JSON.stringify([["p", alice]]), pubkey)
  const event = await signedEvent(signer, EventKind.MuteList, [["p", bob]], content)
  await withList([event], async ({ system, relay }) => {
    await publishListChange(mute(system, bob, false))
    expect(relay.received[0].tags).toEqual([])
    expect(JSON.parse(await signer.nip44Decrypt(relay.received[0].content, pubkey))).toEqual([["p", alice]])
  })
})

test("a public list change leaves the private content alone", async () => {
  const event = await signedEvent(signer, EventKind.BlossomServerList, [], "private-bytes")
  await withList([event], async ({ system, relay }) => {
    await publishListChange({
      ...mute(system, bob),
      kind: EventKind.BlossomServerList,
      tag: ["server", "https://one.example/"],
      encrypted: false,
    })
    expect(relay.received[0].content).toBe("private-bytes")
    expect(relay.received[0].tags).toEqual([["server", "https://one.example/"]])
  })
})
