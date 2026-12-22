import { EventBuilder, type EventKind, PrivateKeySigner, type NostrEvent } from "@snort/system"

const NIP46_KIND = 24133

type Sub = { ws: Bun.ServerWebSocket<unknown>; id: string; p?: string }

export interface FakeBunkerOptions {
  secret: string
  replySecret?: string
  refuse?: boolean
  silent?: boolean
  signDelayMs?: number
}

export class FakeBunker {
  readonly signer = PrivateKeySigner.random()
  readonly user = PrivateKeySigner.random()
  readonly methods: string[] = []
  readonly signed: NostrEvent[] = []
  #subs: Sub[] = []
  #server: ReturnType<typeof Bun.serve>
  #peers = new Set<string>()

  constructor(readonly opts: FakeBunkerOptions) {
    this.#server = Bun.serve({
      port: 0,
      fetch: (req, server) =>
        server.upgrade(req, { data: undefined }) ? undefined : new Response("relay", { status: 404 }),
      websocket: {
        message: (ws, raw) => this.#onMessage(ws, String(raw)),
        close: ws => {
          this.#subs = this.#subs.filter(s => s.ws !== ws)
        },
      },
    })
  }

  get relay() {
    return `ws://localhost:${this.#server.port}`
  }

  get bunkerUrl() {
    return `bunker://${this.signer.getPubKey()}?relay=${encodeURIComponent(this.relay)}&secret=${this.opts.secret}`
  }

  stop() {
    this.#server.stop(true)
  }

  async #send(to: string, payload: object) {
    const eb = new EventBuilder()
      .kind(NIP46_KIND as EventKind)
      .content(await this.signer.nip44Encrypt(JSON.stringify(payload), to))
      .tag(["p", to])
    const ev = await eb.buildAndSign(this.signer)
    this.#deliver(ev)
  }

  #deliver(ev: NostrEvent) {
    const p = ev.tags.find(t => t[0] === "p")?.[1]
    for (const s of this.#subs) {
      if (s.p === p) s.ws.send(JSON.stringify(["EVENT", s.id, ev]))
    }
  }

  async connectToClient(clientPubkey: string) {
    await this.#send(clientPubkey, { id: crypto.randomUUID(), result: this.opts.replySecret ?? this.opts.secret })
  }

  async waitForSubscriber(pubkey: string, ms = 5000) {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (this.#subs.some(s => s.p === pubkey)) return
      await new Promise(r => setTimeout(r, 20))
    }
    throw new Error("client never subscribed")
  }

  async #onMessage(ws: Bun.ServerWebSocket<unknown>, raw: string) {
    const msg = JSON.parse(raw)
    if (msg[0] === "REQ") {
      this.#subs.push({ ws, id: msg[1], p: msg[2]?.["#p"]?.[0] })
    } else if (msg[0] === "EVENT") {
      const ev = msg[1] as NostrEvent
      ws.send(JSON.stringify(["OK", ev.id, true, ""]))
      const to = ev.tags.find(t => t[0] === "p")?.[1]
      if (to === this.signer.getPubKey()) await this.#onRequest(ev)
    } else if (msg[0] === "CLOSE") {
      this.#subs = this.#subs.filter(s => !(s.ws === ws && s.id === msg[1]))
    }
  }

  async #onRequest(ev: NostrEvent) {
    const req = JSON.parse(await this.signer.nip44Decrypt(ev.content, ev.pubkey))
    if (!("method" in req)) return
    this.methods.push(req.method)
    if (this.opts.silent) return
    const reply = (r: object) => this.#send(ev.pubkey, { id: req.id, ...r })
    if (this.opts.refuse) return reply({ result: "", error: "user rejected" })
    switch (req.method) {
      case "connect": {
        const given = req.params?.[1]
        if (given !== this.opts.secret && !this.#peers.has(ev.pubkey))
          return reply({ result: "", error: "invalid secret" })
        this.#peers.add(ev.pubkey)
        return reply({ result: this.opts.replySecret ?? "ack" })
      }
      case "get_public_key":
        return reply({ result: this.user.getPubKey() })
      case "sign_event": {
        if (this.opts.signDelayMs) await new Promise(r => setTimeout(r, this.opts.signDelayMs))
        const signed = await this.user.sign({ ...JSON.parse(req.params[0]), pubkey: this.user.getPubKey() })
        this.signed.push(signed)
        return reply({ result: JSON.stringify(signed) })
      }
      case "nip04_encrypt":
        return reply({ result: await this.user.nip4Encrypt(req.params[1], req.params[0]) })
      case "nip04_decrypt":
        return reply({ result: await this.user.nip4Decrypt(req.params[1], req.params[0]) })
      case "disconnect":
        return reply({ result: "ack" })
    }
  }
}
