import type { NostrEvent, ReqFilter } from "@snort/system"

export function localRelay(events: Array<NostrEvent>) {
  const received: Array<NostrEvent> = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, srv) => (srv.upgrade(req, { data: undefined }) ? undefined : new Response("{}")),
    websocket: {
      message(ws, raw) {
        const [type, second, ...filters] = JSON.parse(String(raw))
        if (type === "EVENT") {
          received.push(second)
          ws.send(JSON.stringify(["OK", second.id, true, ""]))
        }
        if (type !== "REQ") return
        for (const ev of events) {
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
