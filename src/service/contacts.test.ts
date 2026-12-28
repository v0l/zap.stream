import { expect, test } from "bun:test"
import { EventKind, PrivateKeySigner, type NostrEvent, type RequestBuilder } from "@snort/system"
import { localRelay, localSystem, signedEvent } from "@/test/relay"
import { publishFollowChange } from "./contacts"

const outside = "b".repeat(64)
const target = "c".repeat(64)

function writeOnlyPool() {
  return new Map([["wss://out.example/", { ephemeral: false, settings: { read: false, write: true } }]])
}

test("following keeps follows made in other clients and the existing content", async () => {
  const signer = new PrivateKeySigner("1".repeat(64))
  const pubkey = signer.getPubKey()
  const remote = {
    id: "1".repeat(64),
    sig: "",
    pubkey,
    kind: EventKind.ContactList,
    created_at: 1000,
    content: '{"wss://relay":{"read":true,"write":true}}',
    tags: [
      ["p", outside, "wss://hint", "petname"],
      ["t", "kept"],
    ],
  } as NostrEvent
  const sent: Array<NostrEvent> = []
  const fakeSystem = (fetched: () => Array<NostrEvent>) => {
    const fetchLatest = async () => fetched()
    const write = async (_: string, ev: NostrEvent) => {
      sent.push(ev)
      return { ok: true }
    }
    return { pool: writeOnlyPool(), Fetch: fetchLatest, WriteOnceToRelay: write }
  }
  const system = fakeSystem(() => [remote])
  await publishFollowChange({
    system: system as never,
    signer,
    pubkey,
    target,
    follow: true,
    fallbackFollows: [],
  })
  expect(sent.length).toBe(1)
  expect(sent[0].tags).toEqual([
    ["p", outside, "wss://hint", "petname"],
    ["t", "kept"],
    ["p", target],
  ])
  expect(sent[0].content).toBe(remote.content)
  expect(sent[0].created_at).toBeGreaterThan(remote.created_at)

  await publishFollowChange({
    system: fakeSystem(() => [sent[0]]) as never,
    signer,
    pubkey,
    target,
    follow: false,
  })
  expect(sent[1].tags).toEqual([
    ["p", outside, "wss://hint", "petname"],
    ["t", "kept"],
  ])
})

function relayWorld(events: Array<{ relay?: string; ev: Partial<NostrEvent> }>, connected: Array<string> = []) {
  const sent: Array<NostrEvent> = []
  const queryIds: Array<string> = []
  const fetch = async (rb: RequestBuilder) => {
    queryIds.push(rb.id)
    const filters = rb.buildRaw()
    const answeredFirst = filters.filter(f => !f.relays)
    return (answeredFirst.length ? answeredFirst : filters).flatMap(f =>
      events
        .filter(e => (e.relay ? f.relays?.includes(e.relay) : !f.relays))
        .map(e => e.ev)
        .filter(e => f.kinds?.some(k => k === e.kind) && f.authors?.some(a => a === e.pubkey)),
    )
  }
  const write = async (_: string, ev: NostrEvent) => {
    if (!sent.includes(ev)) sent.push(ev)
    return { ok: true }
  }
  const pool = new Map([
    ...writeOnlyPool(),
    ...connected.map(url => [url, { ephemeral: false, settings: { read: true, write: true } }] as const),
  ])
  const system = { pool, Fetch: fetch, WriteOnceToRelay: write }
  return { system: system as never, sent, queryIds }
}

function countingSigner() {
  const signer = new PrivateKeySigner("1".repeat(64))
  const sign = signer.sign.bind(signer)
  const count = { signed: 0 }
  signer.sign = ev => {
    count.signed++
    return sign(ev)
  }
  return { signer, pubkey: signer.getPubKey(), count }
}

for (const [name, follow, fallbackFollows, createIfMissing] of [
  ["follow without a fallback", true, undefined, false],
  ["follow with an empty fallback", true, [], false],
  ["unfollow", false, [], false],
  ["confirmed unfollow", false, [], true],
] as const) {
  test(`${name} publishes nothing when no follow list is found`, async () => {
    const { signer, pubkey, count } = countingSigner()
    const world = relayWorld([])
    const result = await publishFollowChange({
      system: world.system,
      signer,
      pubkey,
      target,
      follow,
      fallbackFollows: fallbackFollows ? [...fallbackFollows] : undefined,
      createIfMissing,
    })
    expect(result).toEqual({ status: "no-list" })
    expect(count.signed).toBe(0)
    expect(world.sent).toEqual([])
  })
}

test("a confirmed follow without a list creates one with only that follow", async () => {
  const { signer, pubkey } = countingSigner()
  const world = relayWorld([])
  const opts = { system: world.system, signer, pubkey, target, follow: true }
  await publishFollowChange(opts)
  await publishFollowChange({ ...opts, createIfMissing: true })
  expect(world.sent.map(e => e.tags)).toEqual([[["p", target]]])
  expect(new Set(world.queryIds).size).toBe(world.queryIds.length)
})

test("a failed relay read publishes nothing", async () => {
  const { signer, pubkey, count } = countingSigner()
  const fetch = async () => {
    throw new Error("EOSE never received")
  }
  const write = async () => ({ ok: true })
  const system = { pool: new Map(), Fetch: fetch, WriteOnceToRelay: write }
  const result = await publishFollowChange({ system: system as never, signer, pubkey, target, follow: true })
  expect(result).toEqual({ status: "unreadable" })
  expect(count.signed).toBe(0)
})

test("a login state fallback with entries is kept", async () => {
  const { signer, pubkey } = countingSigner()
  const world = relayWorld([])
  await publishFollowChange({
    system: world.system,
    signer,
    pubkey,
    target,
    follow: true,
    fallbackFollows: [outside],
  })
  expect(world.sent.map(e => e.tags)).toEqual([
    [
      ["p", outside],
      ["p", target],
    ],
  ])
})

test("a list on a connected relay that the outbox model skips is found", async () => {
  const { signer, pubkey } = countingSigner()
  const world = relayWorld(
    [
      { ev: { kind: EventKind.Relays, pubkey, created_at: 10, tags: [["r", "wss://mine.example/"]] } },
      {
        relay: "wss://connected.example/",
        ev: { kind: EventKind.ContactList, pubkey, created_at: 1000, content: "", tags: [["p", outside]] },
      },
    ],
    ["wss://connected.example/"],
  )
  await publishFollowChange({ system: world.system, signer, pubkey, target, follow: true })
  expect(world.sent.map(e => e.tags)).toEqual([
    [
      ["p", outside],
      ["p", target],
    ],
  ])
})

test("a NostrSystem finds a list that is only on the user's write relay", async () => {
  const { signer, pubkey } = countingSigner()
  const write = localRelay([await signedEvent(signer, EventKind.ContactList, [["p", outside]])])
  const { system, relay, close } = await localSystem([
    await signedEvent(signer, EventKind.Relays, [["r", write.url, "write"]]),
  ])
  try {
    await publishFollowChange({ system, signer, pubkey, target, follow: true })
    const tags = [
      ["p", outside],
      ["p", target],
    ]
    expect(write.received.map(e => e.tags)).toEqual([tags])
    expect(relay.received.map(e => e.tags)).toEqual([tags])
  } finally {
    write.stop()
    close()
  }
}, 10_000)

test("a list that only lives on a NIP-65 write relay is found", async () => {
  const { signer, pubkey } = countingSigner()
  const world = relayWorld([
    {
      ev: {
        kind: EventKind.Relays,
        pubkey,
        created_at: 10,
        tags: [
          ["r", "wss://mine.example/", "write"],
          ["r", "wss://inbox.example/", "read"],
        ],
      },
    },
    {
      relay: "wss://mine.example/",
      ev: { kind: EventKind.ContactList, pubkey, created_at: 1000, content: "", tags: [["p", outside]] },
    },
  ])
  await publishFollowChange({ system: world.system, signer, pubkey, target, follow: true })
  expect(world.sent.map(e => e.tags)).toEqual([
    [
      ["p", outside],
      ["p", target],
    ],
  ])
})
