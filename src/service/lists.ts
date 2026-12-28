import {
  decryptSigner,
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

type Tags = Array<Array<string>>

export type ListChangeResult =
  | { status: "published"; event: NostrEvent; entries: Tags }
  | { status: "no-list" }
  | { status: "unreadable" }

interface ListSource {
  system: Pick<SystemInterface, "Fetch" | "WriteOnceToRelay" | "pool">
  signer: EventSigner
  pubkey: string
  kind: EventKind
  fallbackTags?: Tags
  createIfMissing?: boolean
  publishFirst?: Array<NostrEvent>
}

interface TagToggle {
  tag: Array<string>
  present: boolean
  encrypted?: boolean
  same?: (other: Array<string>) => boolean
  edit?: never
}

interface TagEdit {
  edit: (tags: Tags) => Tags
}

export type ListChange = ListSource & (TagToggle | TagEdit)

async function fetchLatestReplaceable(
  system: Pick<SystemInterface, "Fetch">,
  kind: EventKind,
  author: string,
  relaySets: Array<Array<string> | undefined>,
) {
  const results = await Promise.all(
    relaySets.map(async relays => {
      const rb = new RequestBuilder(`list-change:${kind}:${author}:${crypto.randomUUID()}`)
      rb.withOptions({ skipCache: true })
      const filter = rb.withFilter().kinds([kind]).authors([author])
      if (relays) filter.relay(relays)
      return await system.Fetch(rb)
    }),
  )
  return results
    .flat()
    .filter(e => e.kind === kind && e.pubkey === author)
    .reduce<NostrEvent | undefined>((best, ev) => (!best || ev.created_at > best.created_at ? ev : best), undefined)
}

function connectedRelays(system: ListChange["system"], use: "read" | "write") {
  return [...system.pool].filter(([, c]) => !c.ephemeral && c.settings[use]).map(([url]) => url)
}

async function fetchWriteRelays(system: ListChange["system"], author: string) {
  const relayList = await fetchLatestReplaceable(system, EventKind.Relays, author, [undefined, MetadataRelays])
  const relays = relayList ? parseRelaysFromKind(relayList) : undefined
  return relays?.filter(r => r.settings.write).map(r => r.url) ?? []
}

async function readList(system: ListChange["system"], kind: EventKind, author: string) {
  try {
    const writeRelays = await fetchWriteRelays(system, author)
    const relaySets = [undefined, connectedRelays(system, "read")]
    if (writeRelays.length > 0) relaySets.push(writeRelays)
    return { writeRelays, latest: await fetchLatestReplaceable(system, kind, author, relaySets) }
  } catch (e) {
    console.error(e)
  }
}

async function send(system: ListChange["system"], event: NostrEvent, writeRelays: string[]) {
  const relays = new Set([...connectedRelays(system, "write"), ...writeRelays])
  const replies = await Promise.allSettled([...relays].map(url => system.WriteOnceToRelay(url, event)))
  if (!replies.some(r => r.status === "fulfilled" && r.value.ok)) {
    throw new Error(`No relay accepted the kind ${event.kind} event, tried ${relays.size}`)
  }
}

function isTags(value: unknown): value is Tags {
  return Array.isArray(value) && value.every(t => Array.isArray(t) && t.every(v => typeof v === "string"))
}

async function readPrivateTags(content: string, signer: EventSigner) {
  if (!content) return []
  try {
    const tags: unknown = JSON.parse(await decryptSigner(content, signer))
    return isTags(tags) ? tags : undefined
  } catch (e) {
    console.error(e)
    return undefined
  }
}

function setTag(tags: Tags, tag: Array<string>, present: boolean, same: (other: Array<string>) => boolean) {
  if (!present) return tags.filter(t => !same(t))
  return tags.some(same) ? tags : [...tags, tag]
}

async function applyChange(change: ListChange, tags: Tags, content: string) {
  if (change.edit) {
    const edited = change.edit(tags)
    return { tags: edited, content, entries: edited }
  }
  const { signer, pubkey, tag, present } = change
  const same = change.same ?? (t => t[0] === tag[0] && t[1] === tag[1])
  if (!change.encrypted) {
    const toggled = setTag(tags, tag, present, same)
    return { tags: toggled, content, entries: toggled }
  }
  const secret = await readPrivateTags(content, signer)
  if (!secret) return undefined
  const entries = setTag(secret, tag, present, same)
  return {
    tags: present ? tags : setTag(tags, tag, false, same),
    content: entries.length > 0 ? await signer.nip44Encrypt(JSON.stringify(entries), pubkey) : "",
    entries,
  }
}

async function publish(change: ListChange): Promise<ListChangeResult> {
  const { system, signer, pubkey, kind } = change
  const read = await readList(system, kind, pubkey)
  if (!read) return { status: "unreadable" }
  const { latest, writeRelays } = read
  const base = latest?.tags ?? change.fallbackTags ?? (change.createIfMissing ? [] : undefined)
  if (!base) return { status: "no-list" }

  const changed = await applyChange(change, base, latest?.content ?? "")
  if (!changed) return { status: "unreadable" }
  const { tags, content, entries } = changed

  const unsigned = {
    id: "",
    sig: "",
    pubkey,
    kind,
    created_at: Math.max(unixNow(), (latest?.created_at ?? 0) + 1),
    content,
    tags,
  } as NostrEvent
  unsigned.id = EventExt.createId(unsigned)
  const event = await signer.sign(unsigned)
  for (const first of change.publishFirst ?? []) {
    await send(system, first, writeRelays)
  }
  await send(system, event, writeRelays)
  return { status: "published", event, entries }
}

let queue: Promise<unknown> = Promise.resolve()

export function publishListChange(change: ListChange) {
  const result = queue.then(() => publish(change))
  queue = result.catch(() => {})
  return result
}
