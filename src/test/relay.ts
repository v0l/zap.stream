import { EventExt, MetadataRelays, NostrSystem, type EventSigner, type NostrEvent, type ReqFilter } from "@snort/system"
import { NativeResponse } from "./native"

export function localRelay(events: Array<NostrEvent> = []) {
  const stored = [...events]
  const received: Array<NostrEvent> = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, srv) => {
      if (!srv.upgrade(req, { data: undefined })) return new NativeResponse("{}")
    },
    websocket: {
      message(ws, raw) {
        const [type, second, ...filters] = JSON.parse(String(raw))
        if (type === "EVENT") {
          received.push(second)
          stored.push(second)
          ws.send(JSON.stringify(["OK", second.id, true, ""]))
        }
        if (type !== "REQ") return
        for (const ev of stored) {
          if ((filters as Array<ReqFilter>).some(f => f.kinds?.includes(ev.kind) && f.authors?.includes(ev.pubkey))) {
            ws.send(JSON.stringify(["EVENT", second, ev]))
          }
        }
        ws.send(JSON.stringify(["EOSE", second]))
      },
    },
  })
  return { url: `ws://127.0.0.1:${server.port}/`, received, stop: () => server.stop(true) }
}

export async function signedEvent(
  signer: EventSigner,
  kind: number,
  tags: Array<Array<string>>,
  content = "",
  created_at = 1000,
) {
  const pubkey = await signer.getPubKey()
  const ev = { id: "", sig: "", pubkey, kind, created_at, content, tags } as NostrEvent
  ev.id = EventExt.createId(ev)
  return await signer.sign(ev)
}

export async function localSystem(events: Array<NostrEvent> = []) {
  const relay = localRelay(events)
  const publicMetadataRelays = MetadataRelays.splice(0, MetadataRelays.length, relay.url)
  const system = new NostrSystem({ disableSyncModule: true })
  await system.ConnectToRelay(relay.url, { read: true, write: true })
  return {
    system,
    relay,
    close: () => {
      for (const [url] of system.pool) system.pool.disconnect(url)
      MetadataRelays.splice(0, MetadataRelays.length, ...publicMetadataRelays)
      relay.stop()
    },
  }
}
