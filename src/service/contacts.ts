import {
  EventExt,
  EventKind,
  MetadataRelays,
  parseRelaysFromKind,
  RequestBuilder,
  type NostrEvent,
  type SystemInterface,
} from "@snort/system"
import type { EventSigner } from "@snort/system"
import { unixNow } from "@snort/shared"

export function latestEvent<T extends { created_at: number }>(events: Array<T>) {
  return events.reduce<T | undefined>((best, ev) => (!best || ev.created_at > best.created_at ? ev : best), undefined)
}

export function applyFollowChange(tags: Array<Array<string>>, pubkey: string, follow: boolean) {
  const rest = tags.filter(t => !(t[0] === "p" && t[1] === pubkey))
  return follow ? [...rest, ["p", pubkey]] : rest
}

async function fetchLatestReplaceable(
  system: Pick<SystemInterface, "Fetch">,
  kind: EventKind,
  author: string,
  relaySets: Array<Array<string> | undefined> = [undefined],
) {
  const results = await Promise.all(
    relaySets.map(async relays => {
      const rb = new RequestBuilder(`follow-change:${kind}:${author}:${crypto.randomUUID()}`)
      const filter = rb.withFilter().kinds([kind]).authors([author])
      if (relays) filter.relay(relays)
      try {
        return await system.Fetch(rb)
      } catch (e) {
        console.error(e)
        return []
      }
    }),
  )
  return latestEvent(results.flat().filter(e => e.kind === kind && e.pubkey === author))
}

export async function fetchLatestContacts(system: Pick<SystemInterface, "Fetch" | "pool">, author: string) {
  const connected = [...system.pool].filter(([, c]) => !c.ephemeral && c.settings.read).map(([url]) => url)
  const found = await fetchLatestReplaceable(system, EventKind.ContactList, author, [undefined, connected])
  if (found) return found
  const relayList = await fetchLatestReplaceable(system, EventKind.Relays, author, [undefined, MetadataRelays])
  const writeRelays = (relayList && parseRelaysFromKind(relayList))?.filter(r => r.settings.write).map(r => r.url)
  if (!writeRelays?.length) return undefined
  return await fetchLatestReplaceable(system, EventKind.ContactList, author, [writeRelays])
}

export async function publishFollowChange(opts: {
  system: Pick<SystemInterface, "Fetch" | "BroadcastEvent" | "pool">
  signer: EventSigner
  pubkey: string
  target: string
  follow: boolean
  fallbackFollows?: Array<string>
  createIfMissing?: boolean
}): Promise<{ status: "published"; event: NostrEvent } | { status: "no-list" }> {
  const latest = await fetchLatestContacts(opts.system, opts.pubkey)
  const fallbackTags = opts.fallbackFollows?.length ? opts.fallbackFollows.map(p => ["p", p]) : undefined
  const baseTags = latest?.tags ?? fallbackTags ?? (opts.follow && opts.createIfMissing ? [] : undefined)
  if (!baseTags) return { status: "no-list" }
  const created_at = Math.max(unixNow(), (latest?.created_at ?? 0) + 1)
  const unsigned = {
    id: "",
    sig: "",
    pubkey: opts.pubkey,
    kind: EventKind.ContactList,
    created_at,
    content: latest?.content ?? "",
    tags: applyFollowChange(baseTags, opts.target, opts.follow),
  } as NostrEvent
  unsigned.id = EventExt.createId(unsigned)
  const signed = await opts.signer.sign(unsigned)
  await opts.system.BroadcastEvent(signed)
  return { status: "published", event: signed }
}
