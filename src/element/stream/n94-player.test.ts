import { afterEach, describe, expect, it, mock } from "bun:test"
import type mpegts from "mpegts.js"
import { EventKind, NostrLink, type SystemInterface, type TaggedNostrEvent } from "@snort/system"
import { NostrPrefix } from "@snort/shared"
import { findTag } from "@/utils"
import { Nip94Loader } from "./n94-player"

type EventHandler = (evs: Array<TaggedNostrEvent>) => void

class FakeQuery {
  calls: Array<string> = []
  snapshot: Array<TaggedNostrEvent> | undefined
  #listeners = new Set<EventHandler>()

  constructor(initialSnapshot?: Array<TaggedNostrEvent>) {
    this.snapshot = initialSnapshot
  }

  on(event: string, fn: EventHandler) {
    if (event === "event") {
      this.calls.push("on:event")
      this.#listeners.add(fn)
    }
  }

  off(event: string, fn: EventHandler) {
    if (event === "event") {
      this.calls.push("off:event")
      this.#listeners.delete(fn)
    }
  }

  uncancel() {
    this.calls.push("uncancel")
  }

  start() {
    this.calls.push("start")
  }

  cancel() {
    this.calls.push("cancel")
  }

  emitEvents(evs: Array<TaggedNostrEvent>) {
    for (const fn of Array.from(this.#listeners)) {
      fn(evs)
    }
  }

  get listenerCount() {
    return this.#listeners.size
  }
}

// sha256 of the empty string — matches the empty body the fetch spy returns
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

function makeSegmentEvent(id: string, url: string, pubkey: string, created = 1700000000): TaggedNostrEvent {
  return {
    id,
    pubkey,
    created_at: created,
    kind: EventKind.FileHeader,
    content: "",
    sig: "0".repeat(128),
    relays: ["wss://relay.example"],
    tags: [
      ["url", url],
      ["m", "video/mp2t"],
      ["x", EMPTY_SHA256],
    ],
  }
}

// encode() builds a checksum-valid naddr whose author is TEST_PUBKEY, so the
// loader's author filter at n94-player.tsx accepts makeSegmentEvent's events
const TEST_PUBKEY = "a".repeat(64)
const TEST_LINK = new NostrLink(NostrPrefix.Address, "n94-test-stream", EventKind.LiveEvent, TEST_PUBKEY)
const TEST_NADDR_URL = TEST_LINK.encode()

const noop = () => {}

// mpegts assigns these before open() in production; stubs keep #loadNext
// hermetic (otherwise a fetched segment hits the catch/retry path forever)
function attachCallbacks(
  loader: Nip94Loader,
  onDataArrival: (buf: ArrayBuffer, byteStart: number, byteLength: number) => void = noop,
) {
  Object.assign(loader, {
    onDataArrival,
    onError: noop,
    onComplete: noop,
  })
  return loader
}

function makeLoader(system: SystemInterface, onDataArrival?: () => void) {
  return attachCallbacks(new Nip94Loader(undefined as never, { system } as unknown as mpegts.Config), onDataArrival)
}

function makeSystem(query: FakeQuery) {
  return { Query: mock(() => query) } as unknown as SystemInterface
}

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function createFetchSpy() {
  const fetchSpy = mock(async (_url: string) => new Response(new Uint8Array(), { status: 200 }))
  globalThis.fetch = fetchSpy as unknown as typeof fetch
  return fetchSpy
}

describe("Nip94Loader query lifecycle", () => {
  it("attaches the event handler before calling uncancel() and start() on first mount", () => {
    const query = new FakeQuery([])
    const system = makeSystem(query)
    const loader = makeLoader(system)
    createFetchSpy()

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)

    expect(system.Query).toHaveBeenCalledTimes(1)
    expect(query.calls).toEqual(["on:event", "uncancel", "start"])
    expect(query.listenerCount).toBe(1)

    loader.abort()
  })

  it("completes open() cleanly when query.snapshot is undefined", () => {
    const query = new FakeQuery(undefined)
    const loader = makeLoader(makeSystem(query))
    createFetchSpy()

    expect(() => loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)).not.toThrow()
    expect(query.calls).toEqual(["on:event", "uncancel", "start"])

    loader.abort()
  })

  it("drains only author-matched cached segments and fetches the exact url once", async () => {
    // first event carries a spoofed pubkey — the author filter must reject it
    const spoofed = makeSegmentEvent("spoofed", "https://evil.example/seg.ts", "b".repeat(64))
    const cachedSeg = makeSegmentEvent("seg-1", "https://cdn.example/seg1.ts", TEST_PUBKEY)
    const query = new FakeQuery([spoofed, cachedSeg])
    const loader = makeLoader(makeSystem(query))
    const fetchSpy = createFetchSpy()

    // resolve only when onDataArrival fires, so #loadNext has fully consumed
    // the segment (fetch + sha256 + delivery) before assertions run — no bare
    // microtask flush, and the spy proves exactly one delivery happened
    let arrival: () => void = noop
    const arrived = new Promise<void>(resolve => {
      arrival = resolve
    })
    const onDataArrival = mock(() => {
      arrival()
    })
    Object.assign(loader, { onDataArrival, onError: noop, onComplete: noop })

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await arrived

    expect(query.calls).toEqual(["on:event", "uncancel", "start"])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0][0]).toBe("https://cdn.example/seg1.ts")
    expect(onDataArrival).toHaveBeenCalledTimes(1)

    loader.abort()
  })

  it("detaches its event listener on abort() so a surviving shared query cannot trigger fetches", async () => {
    const query = new FakeQuery([])
    const loader = makeLoader(makeSystem(query))
    const fetchSpy = createFetchSpy()

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    loader.abort()

    expect(query.listenerCount).toBe(0)
    expect(query.calls).toContain("off:event")
    expect(query.calls).toContain("cancel")

    // simulate the shared Query surviving QueryManager's 1s grace window and
    // receiving a new event
    query.emitEvents([makeSegmentEvent("seg-2", "https://cdn.example/seg2.ts", TEST_PUBKEY)])
    await Promise.resolve()

    expect(fetchSpy).toHaveBeenCalledTimes(0)
  })

  it("keeps a destroyed loader silent while a remounted loader on the same query receives new events", async () => {
    const sharedQuery = new FakeQuery([])
    const system = { Query: mock(() => sharedQuery) } as unknown as SystemInterface
    const fetchSpy = createFetchSpy()

    // distinct arrival spies: a leaked first loader would call firstOnData and
    // double-count fetches; a dropped second loader would hang secondArrived
    const firstOnData = mock(noop)
    let notifySecond: () => void = noop
    const secondArrived = new Promise<void>(resolve => {
      notifySecond = resolve
    })
    const secondOnData = mock(() => {
      notifySecond()
    })

    const firstLoader = makeLoader(system, firstOnData)
    firstLoader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    firstLoader.abort()

    const secondLoader = makeLoader(system, () => secondOnData())
    secondLoader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)

    expect(sharedQuery.listenerCount).toBe(1)

    sharedQuery.emitEvents([makeSegmentEvent("seg-3", "https://cdn.example/seg3.ts", TEST_PUBKEY)])
    await secondArrived

    expect(firstOnData).not.toHaveBeenCalled()
    expect(secondOnData).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    secondLoader.abort()
    expect(sharedQuery.listenerCount).toBe(0)
  })

  it("re-open detaches the first query (off + cancel) and subscribes only to the new one", () => {
    const firstQuery = new FakeQuery([])
    const secondQuery = new FakeQuery([])
    const queries = [firstQuery, secondQuery]
    const system = { Query: mock(() => queries.shift()) } as unknown as SystemInterface
    const loader = makeLoader(system)
    createFetchSpy()

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)

    expect(firstQuery.calls).toContain("off:event")
    expect(firstQuery.calls).toContain("cancel")
    expect(firstQuery.listenerCount).toBe(0)
    expect(secondQuery.calls).toEqual(["on:event", "uncancel", "start"])
    expect(secondQuery.listenerCount).toBe(1)

    loader.abort()
  })

  it("clears stale link state when a later open() throws, so late events fetch nothing", () => {
    const query = new FakeQuery([])
    const loader = makeLoader(makeSystem(query))
    const fetchSpy = createFetchSpy()

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    expect(() => loader.open({ url: "not-a-nostr-link" } as unknown as mpegts.MediaSegment)).toThrow()
    // the failed re-open cleaned up the first subscription; the loader is inert
    query.emitEvents([makeSegmentEvent("seg-4", "https://cdn.example/seg4.ts", TEST_PUBKEY)])

    expect(query.listenerCount).toBe(0)
    expect(fetchSpy).toHaveBeenCalledTimes(0)

    loader.abort()
  })
})

describe("Nip94Loader retry/backoff", () => {
  interface FakeTimer {
    id: number
    at: number
    fn: () => void
  }

  const clock = { now: 1_000_000 }
  const timers: Array<FakeTimer> = []
  const scheduledDelays: number[] = []
  const cancelledIds: number[] = []
  const onErrorMessages: string[] = []
  const policy = {
    maxSegmentRetries: 3,
    maxConsecutiveFailures: 5,
    baseBackoffMs: 250,
    maxBackoffMs: 2000,
    now: () => clock.now,
    random: () => 1,
    schedule: (fn: () => void, ms: number) => {
      scheduledDelays.push(ms)
      const id = timers.length + 1
      timers.push({ id, at: clock.now + ms, fn })
      return id
    },
    cancelSchedule: (id: number) => {
      cancelledIds.push(id)
      const i = timers.findIndex(t => t.id === id)
      if (i >= 0) timers.splice(i, 1)
    },
  }

  async function settle(rounds = 200) {
    for (let i = 0; i < rounds; i++) await Promise.resolve()
  }

  // advance the fake clock and fire every due timer (in due order); each
  // fired callback may chain async loader work, so settle between fires
  async function advance(ms: number) {
    clock.now += ms
    for (let round = 0; round < 50; round++) {
      const due = timers.filter(t => t.at <= clock.now).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      timers.splice(timers.indexOf(due), 1)
      due.fn()
      await settle(60)
    }
    await settle(60)
  }

  function makePolicyLoader(query: FakeQuery, onDataArrival?: (buf: ArrayBuffer, byteStart: number, byteLength: number) => void) {
    const system = { Query: mock(() => query) } as unknown as SystemInterface
    const loader = attachCallbacks(
      new Nip94Loader(undefined as never, { system, retryPolicy: policy } as unknown as mpegts.Config),
      onDataArrival,
    )
    return { query, loader }
  }

  const ok200 = () => new Response(new Uint8Array(0), { status: 200 })
  const statusResponse = (status: number, retryAfter?: string) => () =>
    new Response("body", { status, headers: retryAfter ? { "retry-after": retryAfter } : undefined })
  const URL_A = "https://cdn.example/seg-a.ts"
  const URL_B = "https://cdn.example/seg-b.ts"
  const URL_C = "https://cdn.example/seg-c.ts"
  const URL_D = "https://cdn.example/seg-d.ts"

  afterEach(() => {
    timers.length = 0
    scheduledDelays.length = 0
    cancelledIds.length = 0
    onErrorMessages.length = 0
    clock.now = 1_000_000
  })

  it("reports onError and stops (no retry) when onDataArrival throws", async () => {
    const seg = makeSegmentEvent("s1", URL_A, TEST_PUBKEY)
    const onErrorMock = mock((_type: unknown, info: { msg?: string }) => {
      onErrorMessages.push(info?.msg ?? "")
    })
    const { loader } = makePolicyLoader(new FakeQuery([seg]), () => {
      throw new Error("boom")
    })
    const byUrl = new Map<string, Array<() => Response>>([[URL_A, [ok200]]])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    Object.assign(loader, { onError: onErrorMock, onComplete: noop })

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(200)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(onErrorMock).toHaveBeenCalledTimes(1)
    expect(onErrorMessages[0]).toContain("boom")
    expect(timers.length).toBe(0)
    expect(loader.isWorking()).toBe(false)

    loader.abort()
  })

  it("recovers from transient 503s with 250ms/500ms backoff then delivers", async () => {
    const seg = makeSegmentEvent("s1", URL_A, TEST_PUBKEY)
    const onDataArrival = mock(noop)
    const { loader } = makePolicyLoader(new FakeQuery([seg]), onDataArrival)
    const byUrl = new Map<string, Array<() => Response>>([
      [URL_A, [statusResponse(503), statusResponse(503), ok200]],
    ])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(scheduledDelays).toEqual([250])

    await advance(250)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(scheduledDelays).toEqual([250, 500])

    await advance(500)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(timers.length).toBe(0)
    expect(onDataArrival).toHaveBeenCalledTimes(1)

    loader.abort()
  })

  it("exhausts retries on a dead segment then plays the next one", async () => {
    const segA = makeSegmentEvent("seg-a", URL_A, TEST_PUBKEY, 1700000000)
    const segB = makeSegmentEvent("seg-b", URL_B, TEST_PUBKEY, 1700000001)
    const onDataArrival = mock(noop)
    const { loader } = makePolicyLoader(new FakeQuery([segA, segB]), onDataArrival)
    const byUrl = new Map<string, Array<() => Response>>([
      [URL_A, [statusResponse(500), statusResponse(500), statusResponse(500), statusResponse(500)]],
      [URL_B, [ok200]],
    ])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    await advance(250)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    await advance(500)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    await advance(1000)
    // retry budget exhausted: seg-a failed, seg-b fetched and delivered
    expect(fetchSpy).toHaveBeenCalledTimes(5)
    expect(onDataArrival).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls.filter(c => c[0] === URL_A).length).toBe(4)
    expect(fetchSpy.mock.calls.filter(c => c[0] === URL_B).length).toBe(1)
    expect(scheduledDelays).toEqual([250, 500, 1000])

    loader.abort()
  })

  it("skips permanent failures with zero retries (403, sha mismatch, >16 MiB, insecure url)", async () => {
    const bad403 = makeSegmentEvent("p1", URL_A, TEST_PUBKEY, 1700000000)
    const badSha = makeSegmentEvent("p2", URL_B, TEST_PUBKEY, 1700000001)
    badSha.tags = [["url", URL_B], ["m", "video/mp2t"], ["x", "deadbeef".repeat(8)]]
    const oversizedSeg = makeSegmentEvent("p3", URL_C, TEST_PUBKEY, 1700000002)
    const insecure = makeSegmentEvent("p4", "http://cdn.example/insecure.ts", TEST_PUBKEY, 1700000002)
    const segD = makeSegmentEvent("seg-d", URL_D, TEST_PUBKEY, 1700000003)
    const arrivalArgs: Array<[number, number]> = []
    const onDataArrival = mock((_buf: ArrayBuffer, byteStart: number, byteLength: number) => {
      arrivalArgs.push([byteStart, byteLength])
    })
    const { loader } = makePolicyLoader(new FakeQuery([bad403, badSha, oversizedSeg, insecure, segD]), onDataArrival)
    // >16 MiB body via ReadableStream: readCapped self-aborts at the cap and
    // the segment is skipped permanently without deadlocking the loader
    const oversizedBody = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 17; i++) controller.enqueue(new Uint8Array(1024 * 1024).fill(7))
        controller.close()
      },
    })
    const byUrl = new Map<string, Array<() => Response>>([
      [URL_A, [statusResponse(403)]],
      [URL_B, [ok200]],
      [URL_C, [() => new Response(oversizedBody, { status: 200 })]],
      [URL_D, [ok200]],
    ])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const onErrorMock = mock((_type: unknown, info: { msg?: string }) => {
      onErrorMessages.push(info?.msg ?? "")
    })
    Object.assign(loader, { onError: onErrorMock, onComplete: noop })

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(500)

    expect(fetchSpy).toHaveBeenCalledTimes(4)
    expect(fetchSpy.mock.calls.map(c => c[0])).toEqual([URL_A, URL_B, URL_C, URL_D])
    expect(scheduledDelays.length).toBe(0)
    expect(onErrorMock).not.toHaveBeenCalled()
    expect(onDataArrival).toHaveBeenCalledTimes(1)
    // delivery args: (buf, byteStart=0, byteLength)
    expect(onDataArrival.mock.calls[0][1]).toBe(0)
    expect(onDataArrival.mock.calls[0][2]).toBe(0)
    // no deadlock: loader settled out of the loading state
    expect(loader.isWorking()).toBe(false)

    loader.abort()
  })

  it("does not bypass active backoff when a newer segment arrives", async () => {
    const segA = makeSegmentEvent("seg-a", URL_A, TEST_PUBKEY, 1700000000)
    const segB = makeSegmentEvent("seg-b", URL_B, TEST_PUBKEY, 1700000001)
    const onDataArrival = mock(noop)
    // seg-b must be a genuinely NEW arrival (emitted after seg-a is already
    // in backoff), not a deduped duplicate from the initial snapshot
    const { query, loader } = makePolicyLoader(new FakeQuery([segA]), () => onDataArrival())
    const byUrl = new Map<string, Array<() => Response>>([
      [URL_A, [statusResponse(503), ok200]],
      [URL_B, [ok200]],
    ])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // seg-b arrives while seg-a is sleeping in backoff: chronological order
    // must hold — no unscheduled fetch until the retry timer fires
    query.emitEvents([segB])
    await settle(100)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    await advance(250)
    // seg-a retried successfully, then seg-b fetched: chronological order
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(fetchSpy.mock.calls.filter(c => c[0] === URL_A).length).toBe(2)
    expect(fetchSpy.mock.calls.filter(c => c[0] === URL_B).length).toBe(1)

    loader.abort()
  })

  it("abort cancels the pending retry timer and in-flight fetch silently", async () => {
    const segA = makeSegmentEvent("seg-a", URL_A, TEST_PUBKEY, 1700000000)
    const onDataArrival = mock(noop)
    const { loader } = makePolicyLoader(new FakeQuery([segA]), onDataArrival)
    const byUrl = new Map<string, Array<() => Response>>([
      [URL_A, [statusResponse(503), statusResponse(503), ok200]],
    ])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const onErrorMock = mock(noop)
    Object.assign(loader, { onError: onErrorMock, onComplete: noop })

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(200)
    // first attempt failed transiently and armed the 250ms retry timer
    expect(timers.length).toBe(1)

    loader.abort()
    expect(timers.length).toBe(0)
    expect(cancelledIds.length).toBeGreaterThan(0)

    // firing stale timers after abort must be a no-op
    await advance(250)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(onErrorMock).not.toHaveBeenCalled()
    expect(onDataArrival).toHaveBeenCalledTimes(0)
  })

  it("aborts an in-flight fetch silently when abort() runs mid-delivery", async () => {
    const segA = makeSegmentEvent("seg-a", URL_A, TEST_PUBKEY, 1700000000)
    const onDataArrival = mock(noop)
    let releaseA: (() => void) | undefined
    const { loader } = makePolicyLoader(new FakeQuery([segA]), onDataArrival)
    const byUrl = new Map<string, Array<() => Response | Promise<Response>>>([
      [
        URL_A,
        [
          () =>
            new Promise<Response>(resolve => {
              releaseA = () => resolve(ok200())
            }),
        ],
      ],
    ])
    let capturedSignal: AbortSignal | undefined
    const fetchSpy = mock(async (url: string, init?: { signal?: AbortSignal }) => {
      capturedSignal = init?.signal
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const onErrorMock = mock(noop)
    Object.assign(loader, { onError: onErrorMock, onComplete: noop })

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(100)
    // in-flight: fetch called, signal not aborted yet
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(capturedSignal?.aborted).toBe(false)

    loader.abort()
    expect(capturedSignal?.aborted).toBe(true)

    releaseA?.()
    await settle(300)
    // generation guard: the stale completion must be dropped silently
    expect(onDataArrival).not.toHaveBeenCalled()
    expect(onErrorMock).not.toHaveBeenCalled()
  })

  it("trips the circuit breaker after 5 consecutive dead segments", async () => {
    const segs = [1, 2, 3, 4, 5, 6].map(i =>
      makeSegmentEvent(`s${i}`, `https://cdn.example/dead-${i}.ts`, TEST_PUBKEY, 1700000000 + i),
    )
    const onErrorMock = mock((_type: unknown, info: { msg?: string }) => {
      onErrorMessages.push(info?.msg ?? "")
    })
    const onDataArrival = mock(noop)
    const { loader } = makePolicyLoader(new FakeQuery(segs), onDataArrival)
    const byUrl = new Map<string, Array<() => Response>>()
    for (const s of segs) byUrl.set(findTag(s, "url") as string, [statusResponse(403)])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) {
        throw new Error(`unexpected fetch: ${url}`)
      }
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    Object.assign(loader, { onError: onErrorMock, onComplete: noop })

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(500)

    expect(fetchSpy).toHaveBeenCalledTimes(5)
    expect(onErrorMessages.length).toBe(1)
    expect(onErrorMessages[0]).toContain("consecutive segment failures")
    expect(onDataArrival).not.toHaveBeenCalled()
    expect(loader.isWorking()).toBe(false)

    loader.abort()
  })

  it("honors and clamps Retry-After on 429 responses", async () => {
    // Retry-After: 1 -> 1000ms (within the clamp window)
    const seg1 = makeSegmentEvent("r1", URL_A, TEST_PUBKEY, 1700000000)
    const onDataArrival1 = mock(noop)
    const byUrl1 = new Map<string, Array<() => Response>>([[URL_A, [statusResponse(429, "1")]]])
    const { loader: loader1 } = makePolicyLoader(new FakeQuery([seg1]), onDataArrival1)
    const fetchSpy1 = mock(async (url: string) => {
      const h = byUrl1.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy1 as unknown as typeof fetch

    loader1.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(200)
    expect(scheduledDelays).toEqual([1000])

    loader1.abort()
    timers.length = 0
    scheduledDelays.length = 0

    // Retry-After: 120 -> clamped to maxBackoffMs (2000), not 120000ms
    const seg2 = makeSegmentEvent("r2", URL_A, TEST_PUBKEY, 1700000000)
    const onDataArrival2 = mock(noop)
    const byUrl2 = new Map<string, Array<() => Response>>([[URL_A, [statusResponse(429, "120")]]])
    const { loader: loader2 } = makePolicyLoader(new FakeQuery([seg2]), onDataArrival2)
    const fetchSpy2 = mock(async (url: string) => {
      const h = byUrl2.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy2 as unknown as typeof fetch

    loader2.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    await settle(200)
    expect(scheduledDelays).toEqual([2000])

    loader2.abort()
  })

  it("delivers the live segment after an expired 404 backlog without tripping the breaker", async () => {
    const expired = [1, 2, 3, 4, 5].map(i =>
      makeSegmentEvent(`e${i}`, `https://cdn.example/expired-${i}.ts`, TEST_PUBKEY, 1700000000 + i),
    )
    const live = makeSegmentEvent("live", URL_B, TEST_PUBKEY, 1700000010)
    const onDataArrival = mock(noop)
    const { query, loader } = makePolicyLoader(new FakeQuery([...expired, live]), onDataArrival)
    const byUrl = new Map<string, Array<() => Response>>()
    for (const e of expired) byUrl.set(findTag(e, 'url') as string, [statusResponse(404)])
    byUrl.set(URL_B, [ok200])
    const fetchSpy = mock(async (url: string) => {
      const h = byUrl.get(url)?.shift()
      if (!h) throw new Error(`unexpected fetch: ${url}`)
      return h()
    })
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const onErrorMock = mock(noop)
    Object.assign(loader, { onError: onErrorMock, onComplete: noop })

    loader.open({ url: TEST_NADDR_URL } as unknown as mpegts.MediaSegment)
    query.emitEvents([...expired, live])
    for (let round = 0; round < 30; round++) {
      await settle(20)
      console.error("[dbg-r9] round", round, "fetchSpy =", fetchSpy.mock.calls.length, "timers =", timers.length, "status =", loader.status)
    }
    await settle(500)

    // 5 expired 404s fast-skipped WITHOUT incrementing the failure counter,
    // live segment delivered: the breaker never trips on backlog lag
    expect(fetchSpy).toHaveBeenCalledTimes(6)
    expect(onDataArrival).toHaveBeenCalledTimes(1)
    expect(onErrorMock).not.toHaveBeenCalled()
    expect(scheduledDelays.length).toBe(0)
    // backlog fully drained: the loader settled idle awaiting new relay events
    expect(loader.isWorking()).toBe(false)

    loader.abort()
  })
})

