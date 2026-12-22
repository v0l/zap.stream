import "./dom"
import { loginWithRemote } from "../remote-signer"
import { FakeBunker } from "./fake-bunker"

const mode = process.argv[2]
const bunker = new FakeBunker({ secret: "right", refuse: mode === "refuse" })
const url = mode === "secret" ? bunker.bunkerUrl.replace("secret=right", "secret=wrong") : bunker.bunkerUrl
const err = await loginWithRemote(url, undefined, { timeoutMs: 3000 }).catch(e => e)
console.log(JSON.stringify({ kind: err?.kind ?? "none" }))
bunker.stop()
process.exit(0)
