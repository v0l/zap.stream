import { expect, test } from "bun:test"
import { EventExt, MetadataRelays, NostrSystem, PrivateKeySigner, type NostrEvent } from "@snort/system"
import { CARD, USER_CARDS } from "@/const"
import { localRelay } from "@/test/local-relay"
import { publishListChange } from "./replaceable"

test("a user with no relay list gets both the new card and the card list sent", async () => {
  const signer = new PrivateKeySigner("2".repeat(64))
  const pubkey = signer.getPubKey()
  const card = { id: "", sig: "", pubkey, kind: CARD, created_at: 1000, content: "", tags: [["d", "x"]] } as NostrEvent
  card.id = EventExt.createId(card)
  const relay = localRelay([])
  const publicMetadataRelays = MetadataRelays.splice(0, MetadataRelays.length, relay.url)
  const system = new NostrSystem({ disableSyncModule: true })
  try {
    await system.ConnectToRelay(relay.url, { read: true, write: true })
    await publishListChange({
      system,
      signer,
      pubkey,
      kind: USER_CARDS,
      change: tags => tags,
      tagsIfMissing: [],
      publishFirst: [await signer.sign(card)],
    })
    expect(relay.received.map(e => e.kind).sort()).toEqual([USER_CARDS, CARD])
  } finally {
    for (const [url] of system.pool) system.pool.disconnect(url)
    MetadataRelays.splice(0, MetadataRelays.length, ...publicMetadataRelays)
    relay.stop()
  }
})
