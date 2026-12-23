/* eslint-disable @typescript-eslint/ban-ts-comment */
import {
  EventKind,
  type NostrLink,
  type QueryLike,
  RequestBuilder,
  type SystemInterface,
  type TaggedNostrEvent,
  parseNostrLink,
} from "@snort/system"
import { type HTMLProps, useContext, useEffect, useRef } from "react"
import mpegts from "mpegts.js"
import { SnortContext } from "@snort/system-react"
import { findTag, safeMediaUrl } from "@/utils"
import { MAX_SEGMENT_BYTES, readCapped } from "./n94-fetch"
import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex } from "@noble/hashes/utils.js"

interface MediaSegment {
  created: number
  sha256: string
  url: string
  duration: number
  variant: string
  state: "pending" | "done" | "failed"
  attempts: number
  nextAttemptAt: number
}

enum LoaderStatus {
  kIdle = 0,
  kConnecting = 1,
  kBuffering = 2,
  kError = 3,
  kComplete = 4,
}

interface RetryPolicy {
  /** retries per segment after the first failure (4 total attempts) */
  maxSegmentRetries: number
  /** distinct consecutive segment failures before the loader errors out */
  maxConsecutiveFailures: number
  baseBackoffMs: number
  maxBackoffMs: number
  now: () => number
  random: () => number
  schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  cancelSchedule: (id: ReturnType<typeof setTimeout>) => void
}

const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxSegmentRetries: 3,
  maxConsecutiveFailures: 5,
  baseBackoffMs: 250,
  maxBackoffMs: 2_000,
  now: () => Date.now(),
  random: () => Math.random(),
  schedule: (fn, ms) => setTimeout(fn, ms),
  cancelSchedule: id => clearTimeout(id),
}

class PermanentSegmentError extends Error {}
/** HTTP 404: expired backlog segment on CDN lag — fast-skip, never trips the breaker */
class ExpiredSegmentError extends Error {}
class TransientSegmentError extends Error {
  retryAfterMs?: number
  constructor(message: string, retryAfterMs?: number) {
    super(message)
    this.retryAfterMs = retryAfterMs
  }
}

function classifyHttpStatus(status: number, retryAfterHeader: string | null, policy: RetryPolicy): Error {
  if (status === 408 || status === 429 || status >= 500) {
    let retryAfterMs: number | undefined
    if (retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())) {
      const parsed = Number.parseInt(retryAfterHeader.trim(), 10) * 1_000
      retryAfterMs = Math.min(policy.maxBackoffMs, Math.max(policy.baseBackoffMs, parsed))
    }
    return new TransientSegmentError(`HTTP ${status}`, retryAfterMs)
  }
  return new PermanentSegmentError(`HTTP ${status}`)
}

function computeBackoffMs(attempts: number, policy: RetryPolicy, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) return retryAfterMs
  const exp = Math.min(policy.maxBackoffMs, policy.baseBackoffMs * 2 ** Math.max(0, attempts - 1))
  return Math.round(exp * (0.5 + 0.5 * policy.random()))
}
export class Nip94Loader implements mpegts.BaseLoader {
  #system!: SystemInterface
  #query?: QueryLike
  #link?: NostrLink
  #mediaChunks: Map<string, MediaSegment> = new Map()
  #status: LoaderStatus = LoaderStatus.kIdle
  #bytes = 0
  #variant: string = ""
  #generation = 0
  #retryTimer?: ReturnType<typeof setTimeout>
  #retryTargetAt?: number
  #fetchAbort?: AbortController
  #consecutiveFailures = 0
  #policy: RetryPolicy = DEFAULT_RETRY_POLICY

  constructor(_seekHandler: mpegts.SeekHandler, config: mpegts.Config) {
    if ("system" in config) {
      this.#system = config.system as SystemInterface
    } else {
      throw "Invalid config, missing system"
    }
    if ("retryPolicy" in config) {
      this.#policy = { ...DEFAULT_RETRY_POLICY, ...(config as { retryPolicy?: Partial<RetryPolicy> }).retryPolicy }
    }
  }

  // @ts-expect-error
  onContentLengthKnown: (contentLength: number) => void
  // @ts-expect-error
  onURLRedirect: (redirectedURL: string) => void
  // @ts-expect-error
  onDataArrival: (chunk: ArrayBuffer, byteStart: number, receivedLength?: number | undefined) => void
  // @ts-expect-error
  onError: (errorType: mpegts.LoaderErrors, errorInfo: mpegts.LoaderErrorMessage) => void
  // @ts-expect-error
  onComplete: (rangeFrom: number, rangeTo: number) => void

  get _status() {
    return this.#status
  }
  get status() {
    return this.#status
  }

  destroy(): void {
    this.abort()
  }

  isWorking(): boolean {
    return this.#status === LoaderStatus.kBuffering
  }

  type = "nip94"
  get needStashBuffer() {
    return false
  }
  get _needStash() {
    return this.needStashBuffer
  }

  #onEvents = (evs: Array<TaggedNostrEvent>) => {
    const link = this.#link
    if (!link) return
    for (const ev of evs) {
      if (link.author && ev.pubkey !== link.author) continue
      const url = findTag(ev, "url")
      if (!url) continue
      const seg = {
        created: ev.created_at,
        url,
        sha256: findTag(ev, "x"),
        variant: findTag(ev, "d"),
        state: "pending",
        attempts: 0,
        nextAttemptAt: 0,
      } as MediaSegment
      this.#addSegment(seg)
    }
    this.#loadNext()
  }

  open(dataSource: mpegts.MediaSegment) {
    // detach a prior subscription and reset retry/fetch state so re-open
    // cannot orphan a listener or leak timers into the new session
    this.#cleanupLoader()

    const link = parseNostrLink(dataSource.url)
    if (!link) {
      throw new Error("Datasource.url is invalid")
    }
    this.#link = link

    const rb = new RequestBuilder(`n94-stream-${link.encode()}`)
    rb.withOptions({
      leaveOpen: true,
      skipCache: true,
    })
    const f = rb.withFilter().replyToLink([link]).kinds([EventKind.FileHeader]).limit(10)
    // segments must come from the stream's own author; replyToLink alone accepts anyone
    if (link.author) {
      f.authors([link.author])
    } else {
      // event-id links (nevent/note) carry no author — the author filter
      // cannot apply, so third-party segments are accepted for such links
      // (fail-open; documented in the PR).
      console.warn("n94: no author on stream link, accepting segments from any publisher")
    }

    this.#status = LoaderStatus.kConnecting
    this.#query = this.#system.Query(rb)

    // attach before starting so no emission is missed
    this.#query.on("event", this.#onEvents)
    // @snort/system 2.x creates queries without starting them (regression from
    // the snort 2.0 upgrade; 1.5.3 auto-started in the Query constructor) and
    // start() does not clear a pending cancel timestamp.
    this.#query.uncancel()
    this.#query.start()

    // Within the 1s cancel grace window QueryManager.query() reuses the
    // existing Query and skips start() when areFiltersCovered() returns true,
    // so the new listener would see nothing until the next live event. Seed
    // from the feed cache; hash+url dedupe makes overlap idempotent.
    const cached = this.#query.snapshot
    if (Array.isArray(cached) && cached.length > 0) {
      this.#onEvents(cached)
    }
  }

  #cleanupQuery() {
    // clear link state before the guard: a failed re-open (parseNostrLink
    // throwing) must never leave a stale link on the instance
    this.#link = undefined
    if (!this.#query) return
    this.#query.off("event", this.#onEvents)
    this.#query.cancel()
    this.#query = undefined
  }

  #cleanupLoader() {
    this.#generation++
    this.#status = LoaderStatus.kIdle
    this.#clearRetryTimer()
    this.#fetchAbort?.abort()
    this.#fetchAbort = undefined
    this.#loading = false
    this.#consecutiveFailures = 0
    this.#cleanupQuery()
  }

  abort() {
    this.#cleanupLoader()
  }

  #loading = false

  #addSegment(seg: MediaSegment) {
    // key on hash+url so a hostile event reusing a real x with another url can't shadow the genuine segment;
    // the has() check also guarantees a re-emitted relay event never resurrects a done/failed segment
    const key = `${seg.sha256 ?? ""}|${seg.url}`
    if (!this.#mediaChunks.has(key)) {
      this.#mediaChunks.set(key, seg)
    }
    if (!this.#variant) {
      this.#variant = seg.variant
    }
  }

  #nextPendingSegment(): MediaSegment | undefined {
    let earliest: MediaSegment | undefined
    for (const seg of this.#mediaChunks.values()) {
      if (seg.state !== "pending") continue
      if (seg.variant !== this.#variant) continue
      if (!earliest || seg.created < earliest.created) {
        earliest = seg
      }
    }
    return earliest
  }

  #clearRetryTimer() {
    if (this.#retryTimer !== undefined) {
      this.#policy.cancelSchedule(this.#retryTimer)
      this.#retryTimer = undefined
      this.#retryTargetAt = undefined
    }
  }

  #armRetryTimer(runId: number, targetAt: number) {
    if (this.#retryTimer !== undefined && this.#retryTargetAt === targetAt) return
    this.#clearRetryTimer()
    const delay = Math.max(0, targetAt - this.#policy.now())
    this.#retryTargetAt = targetAt
    this.#retryTimer = this.#policy.schedule(() => {
      if (runId !== this.#generation) return
      this.#retryTimer = undefined
      this.#retryTargetAt = undefined
      void this.#loadNext()
    }, delay)
  }

  async #fetchAndVerifySegment(seg: MediaSegment, signal: AbortSignal, abortCb: () => void): Promise<Uint8Array> {
    const safeUrl = safeMediaUrl(seg.url)
    if (!safeUrl) {
      throw new PermanentSegmentError("segment url failed safeMediaUrl check")
    }
    const res = await fetch(safeUrl, { signal })
    // expired backlog segments on CDN lag: skip immediately, never trip the breaker
    if (res.status === 404) {
      throw new ExpiredSegmentError("HTTP 404")
    }
    if (!res.ok) {
      throw classifyHttpStatus(res.status, res.headers.get("retry-after"), this.#policy)
    }
    const bytes = await readCapped(res, MAX_SEGMENT_BYTES, abortCb)
    if (!bytes) {
      throw new PermanentSegmentError("segment exceeds 16 MiB cap")
    }
    if (seg.sha256) {
      const digest = bytesToHex(sha256(bytes))
      if (digest.toLowerCase() !== seg.sha256.toLowerCase()) {
        throw new PermanentSegmentError("segment sha256 mismatch")
      }
    }
    return bytes
  }

  async #loadNext() {
    if (this.#loading || this.#status === LoaderStatus.kError) return
    const seg = this.#nextPendingSegment()
    if (!seg) {
      this.#status = LoaderStatus.kIdle
      return
    }

    const runId = this.#generation
    if (seg.nextAttemptAt > this.#policy.now()) {
      // earliest pending segment is sleeping in backoff: wait for the timer
      // instead of firing an unscheduled fetch that would break byte order
      this.#armRetryTimer(runId, seg.nextAttemptAt)
      return
    }
    this.#clearRetryTimer()
    this.#loading = true
    this.#status = LoaderStatus.kBuffering

    const ctl = new AbortController()
    this.#fetchAbort = ctl

    let data: Uint8Array
    try {
      data = await this.#fetchAndVerifySegment(seg, ctl.signal, () => ctl.abort())
    } catch (err) {
      // generation-only guard: #cleanupLoader() bumps #generation BEFORE
      // aborting ctl, while a readCapped cap-abort only aborts ctl — so a
      // >16 MiB segment correctly falls through to Permanent cleanup below.
      // (runId mismatch ⇒ teardown: exit silently, no retry, no onError.)
      if (runId !== this.#generation) return
      this.#loading = false
      this.#fetchAbort = undefined

      // expired backlog segment (HTTP 404): skip immediately, never retry,
      // never trip the breaker — joining mid-stream must reach live segments
      if (err instanceof ExpiredSegmentError) {
        seg.state = "failed"
        void this.#loadNext()
        return
      }

      const transient =
        !(err instanceof PermanentSegmentError) && seg.attempts < this.#policy.maxSegmentRetries
      if (transient) {
        seg.attempts += 1
        seg.nextAttemptAt = this.#policy.now() + computeBackoffMs(seg.attempts, this.#policy, err instanceof TransientSegmentError ? err.retryAfterMs : undefined)
        this.#armRetryTimer(runId, seg.nextAttemptAt)
        return
      }

      // permanent error, or retry budget exhausted: skip the dead segment
      seg.state = "failed"
      this.#consecutiveFailures += 1
      if (this.#consecutiveFailures >= this.#policy.maxConsecutiveFailures) {
        this.#status = LoaderStatus.kError
        this.onError?.(mpegts.LoaderErrors.EXCEPTION as unknown as mpegts.LoaderErrors, {
          code: -1,
          msg: `n94: ${this.#consecutiveFailures} consecutive segment failures`,
        })
        return
      }
      void this.#loadNext()
      return
    } finally {
      if (runId === this.#generation && this.#fetchAbort === ctl) {
        this.#fetchAbort = undefined
      }
    }

    if (runId !== this.#generation) return

    // mark done BEFORE delivery so a demuxer/callback throw can never re-fetch
    seg.state = "done"
    this.#consecutiveFailures = 0
    this.#loading = false

    const byteStart = this.#bytes
    this.#bytes += data.byteLength
    // slice views over larger backing buffers — trailing bytes corrupt the demuxer
    const buf =
      data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
        ? data.buffer
        : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    try {
      this.onDataArrival?.(buf as ArrayBuffer, byteStart, buf.byteLength)
    } catch (err) {
      if (runId !== this.#generation) return
      this.#status = LoaderStatus.kError
      this.onError?.(mpegts.LoaderErrors.EXCEPTION as unknown as mpegts.LoaderErrors, {
        code: -1,
        msg: err instanceof Error ? err.message : "n94: onDataArrival failed",
      })
      return
    }

    void this.#loadNext()
  }
}

type N94PlayerProps = {
  link: NostrLink
} & Omit<HTMLProps<HTMLVideoElement>, "ref">

export default function Nip94Player({ link, ...props }: N94PlayerProps) {
  const ref = useRef<HTMLVideoElement | null>(null)
  const system = useContext(SnortContext)

  useEffect(() => {
    const videoElement = ref.current
    if (!videoElement) return

    const player = new mpegts.MSEPlayer(
      {
        type: "mse",
        isLive: true,
        url: link.encode(),
      },
      {
        system,
        customLoader: Nip94Loader,
      } as unknown as mpegts.Config,
    )

    player.attachMediaElement(videoElement)
    player.load()
    player.play()

    // destroy the mpegts player on unmount / link change so it doesn't
    // keep streaming in the background
    return () => {
      player.destroy()
    }
  }, [link, system])

  return <video {...props} slot="media" ref={ref} playsInline={true} autoPlay={true}></video>
}
