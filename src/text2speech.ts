import { useEffect, useMemo, useState } from "react"

interface TextToSpeechConfig {
  voiceURI: string | null
  minSats: number
  volume: number
}

export function numberParam(q: URLSearchParams, key: string, fallback: number) {
  const raw = q.get(key)
  if (raw === null || raw.trim() === "") return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

export function parseTextToSpeechParams(q: URLSearchParams): TextToSpeechConfig {
  return {
    voiceURI: q.get("voiceURI"),
    minSats: numberParam(q, "minSats", 21),
    volume: numberParam(q, "volume", 1),
  }
}

export function useTextToSpeechParams(search: string): TextToSpeechConfig {
  return useMemo(() => parseTextToSpeechParams(new URLSearchParams(search)), [search])
}

interface TextToSpeechConfigParams {
  voiceURI: string | null
  minSats: number | null
  volume: number | null
}

/**
 * @param thresholdKey URL parameter that carries the minimum amount. Overlays
 *   that tip in a unit other than sats pass their own name (e.g. `minGrains`).
 */
export function toTextToSpeechParams(
  config: TextToSpeechConfigParams,
  thresholdKey = "minSats",
): URLSearchParams {
  const params = new URLSearchParams()
  if (config.voiceURI) {
    params.set("voiceURI", config.voiceURI)
  }
  if (config.minSats) {
    params.set(thresholdKey, String(config.minSats))
  }
  if (config.volume) {
    params.set("volume", String(config.volume))
  }
  return params
}

export function getVoices() {
  if ("speechSynthesis" in window) {
    return speechSynthesis.getVoices()
  }
  return []
}

export function speak(voice: SpeechSynthesisVoice, text: string, volume: number) {
  try {
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.voice = voice
    utterance.volume = volume
    utterance.rate = 0.8
    speechSynthesis.speak(utterance)
  } catch (e) {
    console.error(e)
  }
}

export function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => getVoices())
  useEffect(() => {
    if (!("speechSynthesis" in window)) return
    const update = () => setVoices(getVoices())
    update()
    speechSynthesis.addEventListener("voiceschanged", update)
    return () => speechSynthesis.removeEventListener("voiceschanged", update)
  }, [])
  return voices
}

type VoiceLike = Pick<SpeechSynthesisVoice, "voiceURI" | "name" | "lang" | "default">

export function pickVoice<T extends VoiceLike>(voices: Array<T>, voiceURI: string | null): T | undefined {
  if (!voiceURI || voices.length === 0) return
  const name = voiceURI.split(/[/:]/).at(-1)?.toLowerCase()
  return (
    voices.find(v => v.voiceURI === voiceURI) ??
    voices.find(v => v.name.toLowerCase() === name || v.voiceURI.toLowerCase().endsWith(name ?? "\0")) ??
    voices.find(v => v.default) ??
    voices[0]
  )
}
