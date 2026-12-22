import { Nip46Signer, PrivateKeySigner } from "@snort/system"

export const RemoteConnectTimeoutMs = 120_000

export type RemoteLoginErrorKind = "invalid" | "timeout" | "refused" | "secret"

export class RemoteLoginError extends Error {
  constructor(
    readonly kind: RemoteLoginErrorKind,
    message: string,
  ) {
    super(message)
  }
}

export interface RemoteConnection {
  url: string
  clientKey: string
}

export interface RemoteLogin extends RemoteConnection {
  pubkey: string
  signer: Nip46Signer
}

export interface RemoteLoginOptions {
  timeoutMs?: number
  signal?: AbortSignal
}

class PeerRecordingSigner extends PrivateKeySigner {
  peer?: string

  override async nip44Decrypt(content: string, otherKey: string) {
    const ret = await super.nip44Decrypt(content, otherKey)
    this.peer ??= otherKey
    return ret
  }
}

function logRemote(event: string, relay: string, detail?: string) {
  console.info(`[nip46] ${event} relay=${relay}${detail ? ` ${detail}` : ""}`)
}

export function isRemoteSignerUrl(input: string) {
  const trimmed = input.trim()
  return trimmed.startsWith("bunker://") || trimmed.startsWith("nostrconnect://")
}

export function parseRemoteUrl(input: string) {
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    throw new RemoteLoginError("invalid", "invalid")
  }
  const relay = u.searchParams.get("relay")
  if (u.protocol !== "bunker:" || !relay || !/^wss?:\/\//.test(relay) || !/^[0-9a-f]{64}$/i.test(u.hostname)) {
    throw new RemoteLoginError("invalid", "invalid")
  }
  return { remotePubkey: u.hostname.toLowerCase(), relay, secret: u.searchParams.get("secret") ?? undefined }
}

export function bunkerUrl(remotePubkey: string, relay: string, secret?: string) {
  const u = new URL(`bunker://${remotePubkey}`)
  u.searchParams.set("relay", relay)
  if (secret) u.searchParams.set("secret", secret)
  return u.toString()
}

export function createNostrConnectRequest(relay: string, name = "zap.stream") {
  const inside = new PeerRecordingSigner(PrivateKeySigner.random().privateKey)
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("")
  const u = new URL(`nostrconnect://${inside.getPubKey()}`)
  u.searchParams.set("relay", relay)
  u.searchParams.set("secret", secret)
  u.searchParams.set("name", name)
  return { uri: u.toString(), relay, inside }
}

function withTimeout<T>(p: Promise<T>, ms: number, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RemoteLoginError("timeout", "timeout")), ms)
    const abort = () => reject(new RemoteLoginError("refused", "cancelled"))
    signal?.addEventListener("abort", abort, { once: true })
    p.then(resolve, reject).finally(() => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
    })
  })
}

function classify(e: unknown, secretExpected: boolean): RemoteLoginError {
  if (e instanceof RemoteLoginError) return e
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : ""
  if (/timed out/i.test(text)) return new RemoteLoginError("timeout", text)
  if (!text && secretExpected) return new RemoteLoginError("secret", "secret")
  return new RemoteLoginError("refused", text || "refused")
}

function untilUnhandledRejection(): { failed: Promise<never>; stop: () => void } {
  let stop = () => {}
  const failed = new Promise<never>((_, reject) => {
    const onEvent = (e: PromiseRejectionEvent) => {
      e.preventDefault()
      reject(e.reason)
    }
    const onProcess = (reason: unknown) => reject(reason)
    globalThis.addEventListener("unhandledrejection", onEvent)
    const proc = typeof process !== "undefined" ? process : undefined
    proc?.on?.("unhandledRejection", onProcess)
    stop = () => {
      globalThis.removeEventListener("unhandledrejection", onEvent)
      proc?.off?.("unhandledRejection", onProcess)
    }
  })
  failed.catch(() => undefined)
  return { failed, stop }
}

async function connectSigner(signer: Nip46Signer, ms: number, signal?: AbortSignal) {
  const guard = untilUnhandledRejection()
  try {
    await withTimeout(Promise.race([signer.init(), guard.failed]), ms, signal)
  } finally {
    guard.stop()
  }
}

export async function loginWithRemote(
  uri: string,
  inside: PeerRecordingSigner | undefined,
  opts: RemoteLoginOptions = {},
): Promise<RemoteLogin> {
  const nostrConnect = uri.trim().startsWith("nostrconnect://")
  let relay: string
  let secretExpected = true
  let knownRemote: string | undefined
  if (nostrConnect) {
    if (!inside) throw new RemoteLoginError("invalid", "invalid")
    relay = unwrapRelay(uri)
  } else {
    const parsed = parseRemoteUrl(uri)
    relay = parsed.relay
    knownRemote = parsed.remotePubkey
    secretExpected = !!parsed.secret
    inside = new PeerRecordingSigner(PrivateKeySigner.random().privateKey)
  }
  const signer = new Nip46Signer(uri.trim(), inside)
  logRemote("connect", relay, nostrConnect ? "flow=nostrconnect" : "flow=bunker")
  try {
    await connectSigner(signer, opts.timeoutMs ?? RemoteConnectTimeoutMs, opts.signal)
    const pubkey = await withTimeout(signer.getPubKey(), opts.timeoutMs ?? RemoteConnectTimeoutMs, opts.signal)
    const remote = knownRemote ?? inside.peer ?? pubkey
    logRemote("approved", relay)
    return { signer, pubkey, url: bunkerUrl(remote, relay), clientKey: inside.privateKey }
  } catch (e) {
    const err = classify(e, secretExpected)
    logRemote(err.kind === "timeout" ? "timeout" : "refused", relay, `reason=${err.kind}`)
    void signer.close().catch(() => undefined)
    throw err
  }
}

function unwrapRelay(uri: string) {
  const relay = new URL(uri).searchParams.get("relay")
  if (!relay) throw new RemoteLoginError("invalid", "invalid")
  return relay
}

const restored = new Map<string, Nip46Signer>()

export function restoreRemoteSigner(pubkey: string, conn: RemoteConnection) {
  const key = `${pubkey}:${conn.url}`
  let signer = restored.get(key)
  if (!signer) {
    signer = new Nip46Signer(conn.url, new PrivateKeySigner(conn.clientKey))
    restored.set(key, signer)
    logRemote("restore", parseRemoteUrl(conn.url).relay)
  }
  return signer
}

export function adoptRemoteSigner(pubkey: string, conn: RemoteConnection, signer: Nip46Signer) {
  restored.set(`${pubkey}:${conn.url}`, signer)
}

export function forgetRemoteSigner(pubkey: string, conn: RemoteConnection) {
  const key = `${pubkey}:${conn.url}`
  const signer = restored.get(key)
  restored.delete(key)
  if (signer) void signer.close().catch(() => undefined)
}

export { PeerRecordingSigner }
