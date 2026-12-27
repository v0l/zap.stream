import { EventKind, type SystemInterface } from "@snort/system"
import type { EventSigner } from "@snort/system"
import { publishListChange, type PublishResult } from "./replaceable"

export function applyFollowChange(tags: Array<Array<string>>, pubkey: string, follow: boolean) {
  const rest = tags.filter(t => !(t[0] === "p" && t[1] === pubkey))
  return follow ? [...rest, ["p", pubkey]] : rest
}

export async function publishFollowChange(opts: {
  system: Pick<SystemInterface, "Fetch" | "BroadcastEvent" | "pool">
  signer: EventSigner
  pubkey: string
  target: string
  follow: boolean
  fallbackFollows?: Array<string>
  createIfMissing?: boolean
}): Promise<PublishResult> {
  const fallbackTags = opts.fallbackFollows?.length ? opts.fallbackFollows.map(p => ["p", p]) : undefined
  return await publishListChange({
    system: opts.system,
    signer: opts.signer,
    pubkey: opts.pubkey,
    kind: EventKind.ContactList,
    change: tags => applyFollowChange(tags, opts.target, opts.follow),
    tagsIfMissing: fallbackTags ?? (opts.follow && opts.createIfMissing ? [] : undefined),
  })
}
