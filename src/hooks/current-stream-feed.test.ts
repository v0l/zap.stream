import { expect, test } from "bun:test"
import { NostrPrefix } from "@snort/shared"
import { NostrLink, type TaggedNostrEvent } from "@snort/system"
import { findTag } from "@/event-tags"
import { liveStreams, pickCurrentStream, streamKey } from "./current-stream-feed"

const host = "a".repeat(64)
function stream(d: string, status: string, created_at: number, starts = 0): TaggedNostrEvent {
  return {
    id: d.padEnd(64, "0"),
    pubkey: host,
    kind: 30311,
    created_at,
    tags: [
      ["d", d],
      ["status", status],
      ["starts", String(starts)],
    ],
    content: "",
    sig: "",
    relays: [],
  }
}

test("widgets follow the live stream when a newer planned or ended event exists", () => {
  const link = new NostrLink(NostrPrefix.PublicKey, host)
  const live = stream("live", "live", 100)
  const planned = stream("next-week", "planned", 200)
  const ended = stream("old", "ended", 150)
  expect(pickCurrentStream(link, [planned, live, ended])?.id).toBe(live.id)
})

function republishInTurn(selected?: string) {
  const link = new NostrLink(NostrPrefix.PublicKey, host)
  const versions = new Map([
    ["one", stream("one", "live", 100, 10)],
    ["two", stream("two", "live", 101, 20)],
  ])
  return ["one", "two", "one", "two"].map((d, i) => {
    versions.set(d, { ...(versions.get(d) as TaggedNostrEvent), created_at: 200 + i })
    return findTag(pickCurrentStream(link, [...versions.values()], selected), "d")
  })
}

test("two live streams republishing in turn do not swap the current stream", () => {
  expect(republishInTurn()).toEqual(["two", "two", "two", "two"])
})

test("the chosen live stream stays chosen across republishes", () => {
  expect(republishInTurn(streamKey(stream("one", "live", 1)))).toEqual(["one", "one", "one", "one"])
})

test("the choice is dropped when that stream ends", () => {
  const link = new NostrLink(NostrPrefix.PublicKey, host)
  const other = stream("two", "live", 100, 20)
  const events = [stream("one", "live", 90, 10), stream("one", "ended", 300, 10), other]
  expect(pickCurrentStream(link, events, streamKey(events[0]))?.id).toBe(other.id)
  expect(liveStreams(link, events).map(a => findTag(a, "d"))).toEqual(["two"])
})

test("with nothing live the newest event is used", () => {
  const link = new NostrLink(NostrPrefix.PublicKey, host)
  const ended = stream("old", "ended", 150)
  const planned = stream("next-week", "planned", 200)
  expect(pickCurrentStream(link, [ended, planned])?.id).toBe(planned.id)
})
