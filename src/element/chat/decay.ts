import { unixNow } from "@snort/shared"
import { useEffect, useState } from "react"

export function parseDecay(value: string | null | undefined) {
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}

export function withoutDecayed<T extends { created_at: number }>(events: T[], decay: number | undefined, now: number) {
  return decay ? events.filter(e => now - e.created_at < decay) : events
}

export function useDecay<T extends { created_at: number }>(events: T[], decay: number | undefined) {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!decay) return
    const timer = setInterval(() => setTick(unixNow()), 1000)
    return () => clearInterval(timer)
  }, [decay])
  return withoutDecayed(events, decay, unixNow())
}
