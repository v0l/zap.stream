import { expect, test } from "bun:test"
import { pickVoice, toTextToSpeechParams } from "./text2speech"

const voice = (voiceURI: string, name: string, isDefault = false) => ({
  voiceURI,
  name,
  lang: "en-US",
  default: isDefault,
})

test("a voice picked in another browser still speaks in OBS", () => {
  const obs = [voice("Microsoft David - English (United States)", "Microsoft David", true), voice("Zira", "Zira")]
  expect(pickVoice(obs, "Microsoft Mark - English (United States)")?.name).toBe("Microsoft David")
})

test("the exact voice wins when it exists", () => {
  const voices = [voice("a", "A", true), voice("b", "B")]
  expect(pickVoice(voices, "b")?.name).toBe("B")
})

test("no voice configured means no speech", () => {
  expect(pickVoice([voice("a", "A", true)], null)).toBeUndefined()
})

test("the minimum amount is written under the unit the overlay tips in", () => {
  const settings = { voiceURI: "Voice", minSats: 25_000, volume: 1 }
  expect([...toTextToSpeechParams(settings)]).toEqual([
    ["voiceURI", "Voice"],
    ["minSats", "25000"],
    ["volume", "1"],
  ])
  expect([...toTextToSpeechParams(settings, "minGrains")]).toEqual([
    ["voiceURI", "Voice"],
    ["minGrains", "25000"],
    ["volume", "1"],
  ])
})
