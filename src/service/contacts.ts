import { EventKind, type EventSigner, type SystemInterface } from "@snort/system"
import { publishListChange } from "./lists"

export function publishFollowChange(opts: {
  system: Pick<SystemInterface, "Fetch" | "WriteOnceToRelay" | "pool">
  signer: EventSigner
  pubkey: string
  target: string
  follow: boolean
  fallbackFollows?: Array<string>
  createIfMissing?: boolean
}) {
  return publishListChange({
    system: opts.system,
    signer: opts.signer,
    pubkey: opts.pubkey,
    kind: EventKind.ContactList,
    tag: ["p", opts.target],
    present: opts.follow,
    fallbackTags: opts.fallbackFollows?.length ? opts.fallbackFollows.map(p => ["p", p]) : undefined,
    createIfMissing: opts.follow && opts.createIfMissing,
  })
}
