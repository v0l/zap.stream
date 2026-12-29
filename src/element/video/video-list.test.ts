import { expect, test } from "bun:test"
import type { TaggedNostrEvent } from "@snort/system"
import { OLD_VIDEO_KIND, VIDEO_KIND } from "@/const"
import { listVideos, pickMoreVideos } from "./video-list"

const host = "1".repeat(64)
const friend = "2".repeat(64)
const stranger = "3".repeat(64)
const troll = "4".repeat(64)

let next = 0
function video(pubkey: string, published: number, d?: string, kind: number = VIDEO_KIND): TaggedNostrEvent {
  const tags = [["published_at", String(published)]]
  if (d) tags.push(["d", d])
  const id = (++next).toString(16).padStart(64, "0")
  return { id, pubkey, kind, tags, content: "", created_at: 1, sig: "", relays: [] }
}

function pick(events: Array<TaggedNostrEvent>, current: TaggedNostrEvent, follows = [friend]) {
  return pickMoreVideos(events, {
    current,
    follows: new Set(follows),
    muted: new Set([troll]),
  })
}

test("videos are newest first without muted channels", () => {
  const a = video(host, 10)
  const b = video(stranger, 20)
  expect(listVideos([a, video(troll, 30), b], new Set([troll]))).toEqual([b, a])
})

test("more videos mixes a few from the channel, then follows, then others", () => {
  const current = video(host, 100)
  const same = [90, 80, 70, 60, 50].map(t => video(host, t))
  const followed = [5, 6].map(t => video(friend, t))
  const others = [95, 1].map(t => video(stranger, t))
  const picked = pick([...others, ...same, ...followed, current, video(troll, 99)], current)

  expect(picked.map(a => a.ev)).toEqual([...same.slice(0, 3), followed[1], followed[0], ...others])
  expect(picked.map(a => a.sameChannel)).toEqual([true, true, true, false, false, false, false])
})

test("more videos leaves room for others when follows post a lot", () => {
  const current = video(host, 100)
  const followed = Array.from({ length: 20 }, (_, i) => video(friend, 50 - i))
  const others = Array.from({ length: 20 }, (_, i) => video(stranger, 90 - i))
  const picked = pick([...followed, ...others], current).map(a => a.ev.pubkey)

  expect(picked).toEqual([...Array(6).fill(friend), ...Array(4).fill(stranger)])
})

test("more videos fills from follows when there is nothing else", () => {
  const followed = Array.from({ length: 20 }, (_, i) => video(friend, 50 - i))
  expect(pick(followed, video(host, 100)).length).toBe(10)
})

test("more videos has no duplicates and never the current one", () => {
  const current = video(host, 100, "now", OLD_VIDEO_KIND)
  const republished = video(host, 100, "now")
  const a = video(stranger, 10, "a")
  const older = video(stranger, 9, "a", OLD_VIDEO_KIND)
  expect(pick([current, republished, a, a, older], current).map(b => b.ev)).toEqual([a])
})
