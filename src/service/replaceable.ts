import {
  EventExt,
  EventKind,
  MetadataRelays,
  parseRelaysFromKind,
  RequestBuilder,
  type EventSigner,
  type NostrEvent,
  type SystemInterface,
} from "@snort/system"
import { unixNow } from "@snort/shared"

export function latestEvent<T extends { created_at: number }>(events: Array<T>) {
  return events.reduce<T | undefined>((best, ev) => (!best || ev.created_at > best.created_at ? ev : best), undefined)
}

async function fetchFromRelaySets(
  system: Pick<SystemInterface, "Fetch">,
  kind: EventKind,
  author: string,
  relaySets: Array<Array<string> | undefined>,
) {
  const results = await Promise.all(
    relaySets.map(async relays => {
      const rb = new RequestBuilder(`replaceable:${kind}:${author}:${crypto.randomUUID()}`)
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

export async function fetchLatestReplaceable(
  system: Pick<SystemInterface, "Fetch" | "pool">,
  kind: EventKind,
  author: string,
) {
  const connected = [...system.pool].filter(([, c]) => !c.ephemeral && c.settings.read).map(([url]) => url)
  const found = await fetchFromRelaySets(system, kind, author, [undefined, connected])
  if (found) return found
  const relayList = await fetchFromRelaySets(system, EventKind.Relays, author, [undefined, MetadataRelays])
  const writeRelays = (relayList && parseRelaysFromKind(relayList))?.filter(r => r.settings.write).map(r => r.url)
  if (!writeRelays?.length) return undefined
  return await fetchFromRelaySets(system, kind, author, [writeRelays])
}

export type PublishResult = { status: "published"; event: NostrEvent } | { status: "no-list" }

export async function publishListChange(opts: {
  system: Pick<SystemInterface, "Fetch" | "BroadcastEvent" | "pool">
  signer: EventSigner
  pubkey: string
  kind: EventKind
  change: (tags: Array<Array<string>>) => Array<Array<string>>
  tagsIfMissing?: Array<Array<string>>
  publishFirst?: Array<NostrEvent>
}): Promise<PublishResult> {
  const latest = await fetchLatestReplaceable(opts.system, opts.kind, opts.pubkey)
  const baseTags = latest?.tags ?? opts.tagsIfMissing
  if (!baseTags) return { status: "no-list" }
  const unsigned = {
    id: "",
    sig: "",
    pubkey: opts.pubkey,
    kind: opts.kind,
    created_at: Math.max(unixNow(), (latest?.created_at ?? 0) + 1),
    content: latest?.content ?? "",
    tags: opts.change(baseTags),
  } as NostrEvent
  unsigned.id = EventExt.createId(unsigned)
  const signed = await opts.signer.sign(unsigned)
  for (const ev of opts.publishFirst ?? []) {
    await opts.system.BroadcastEvent(ev)
  }
  await opts.system.BroadcastEvent(signed)
  return { status: "published", event: signed }
}
