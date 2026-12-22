import "./test/dom"
import { afterEach, expect, spyOn, test } from "bun:test"
import { EventPublisher, EventKind } from "@snort/system"
import { FakeBunker } from "./test/fake-bunker"

const bunkers: FakeBunker[] = []
afterEach(() => {
  for (const b of bunkers.splice(0)) b.stop()
  window.localStorage.clear()
})

function bunker(opts: ConstructorParameters<typeof FakeBunker>[0]) {
  const b = new FakeBunker(opts)
  bunkers.push(b)
  return b
}

async function fresh() {
  const rs = await import("./remote-signer")
  const lg = await import("./login")
  return { ...rs, ...lg }
}

test("bunker url logs in, signs an event and survives a reload", async () => {
  const b = bunker({ secret: "s3cret" })
  const m = await fresh()
  const login = await m.loginWithRemote(b.bunkerUrl, undefined)
  expect(login.pubkey).toBe(b.user.getPubKey())
  m.Login.loginWithRemote(login)

  const stored = window.localStorage.getItem("session") ?? ""
  expect(stored).not.toContain("s3cret")
  expect(JSON.parse(stored).type).toBe("nip46")

  const session = m.Login.takeSnapshot()
  if (!session) throw new Error("no session")
  const pub = m.getPublisher(session)
  const ev = await pub?.note("hello")
  expect(ev?.pubkey).toBe(b.user.getPubKey())
  expect(b.signed.length).toBe(1)

  const store = new m.LoginStore()
  const again = store.takeSnapshot()
  expect(again?.type).toBe(m.LoginType.Nip46)
  m.Login.logout()
  const restored = m.getPublisher(again as never)
  const ev2 = await restored?.generic(eb => eb.kind(EventKind.TextNote).content("after reload"))
  expect(ev2?.sig).toBeTruthy()
  expect(b.signed.length).toBe(2)
  m.forgetRemoteSigner(again?.pubkey ?? "", again?.remote as never)
})

test("nostrconnect flow logs in once the signer approves with the secret", async () => {
  const m = await fresh()
  const req = m.createNostrConnectRequest("ws://placeholder")
  const secret = new URL(req.uri).searchParams.get("secret") ?? ""
  const b = bunker({ secret })
  const uri = req.uri
    .replace(encodeURIComponent("ws://placeholder"), encodeURIComponent(b.relay))
    .replace("ws://placeholder", b.relay)
  const pending = m.loginWithRemote(uri, req.inside)
  await b.waitForSubscriber(req.inside.getPubKey())
  await b.connectToClient(req.inside.getPubKey())
  const login = await pending
  expect(login.pubkey).toBe(b.user.getPubKey())
  expect(login.url.startsWith(`bunker://${b.signer.getPubKey()}`)).toBe(true)
  expect(login.url).not.toContain(secret)
  await login.signer.close()
})

test("a signer that refuses is reported as refused", async () => {
  const b = bunker({ secret: "x", refuse: true })
  const m = await fresh()
  const err = await m.loginWithRemote(b.bunkerUrl, undefined).catch(e => e)
  expect(err.kind).toBe("refused")
})

test("a signer that stays silent times out", async () => {
  const b = bunker({ secret: "x", silent: true })
  const m = await fresh()
  const err = await m.loginWithRemote(b.bunkerUrl, undefined, { timeoutMs: 400 }).catch(e => e)
  expect(err.kind).toBe("timeout")
})

test("a wrong secret is rejected", async () => {
  const b = bunker({ secret: "right" })
  const m = await fresh()
  const url = b.bunkerUrl.replace("secret=right", "secret=wrong")
  const err = await m.loginWithRemote(url, undefined).catch(e => e)
  expect(err.kind).not.toBe(undefined)
  expect(err).toBeInstanceOf(m.RemoteLoginError)
})

test("a malformed url is invalid", async () => {
  const m = await fresh()
  const err = await m.loginWithRemote("bunker://nothex?relay=ws://x", undefined).catch(e => e)
  expect(err.kind).toBe("invalid")
})

test("a slow remote signer still signs a dm and a zap request", async () => {
  const b = bunker({ secret: "s", signDelayMs: 300 })
  const m = await fresh()
  const login = await m.loginWithRemote(b.bunkerUrl, undefined)
  const pub = new EventPublisher(login.signer, login.pubkey)
  const other = b.signer.getPubKey()
  const started = Date.now()
  const dm = await pub.sendDm("hi", other)
  expect(dm.pubkey).toBe(b.user.getPubKey())
  expect(Date.now() - started).toBeGreaterThanOrEqual(300)
  const zap = await pub.generic(eb => eb.kind(EventKind.ZapRequest).content("zap").tag(["p", other]))
  expect(zap.kind).toBe(EventKind.ZapRequest)
  expect(b.signed.map(e => e.kind)).toEqual([4, EventKind.ZapRequest])
  await login.signer.close()
})

test("connect logging never contains the secret", async () => {
  const b = bunker({ secret: "topsecretvalue" })
  const m = await fresh()
  const spy = spyOn(console, "info")
  const login = await m.loginWithRemote(b.bunkerUrl, undefined)
  const lines = spy.mock.calls.map(c => c.join(" ")).join("\n")
  spy.mockRestore()
  expect(lines).toContain("[nip46] connect")
  expect(lines).toContain("[nip46] approved")
  expect(lines).toContain(b.relay)
  expect(lines).not.toContain("topsecretvalue")
  expect(lines).not.toContain(login.clientKey)
  await login.signer.close()
})
