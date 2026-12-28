import { EventKind, UnknownTag } from "@snort/system"
import { useMemo } from "react"
import { removeUndefined, sanitizeRelayUrl } from "@snort/shared"

import { newListPrompt, useListChange } from "@/element/list-change"
import { getList } from "@/login"
import { publishListChange } from "@/service/lists"
import { useLogin } from "./login"

const ServerTag = "server"

export const DefaultMediaServers = [new UnknownTag([ServerTag, "https://nostr.download/"])]

export function useMediaServerList() {
  const login = useLogin()
  const { run, dialog } = useListChange()

  let servers = getList(login, EventKind.BlossomServerList)
  if (servers.length === 0) {
    servers = DefaultMediaServers
  }

  const urls = removeUndefined(servers.map(a => a.toEventTag()))
    .filter(a => a[0] === ServerTag)
    .map(a => a[1])
  const urlKey = urls.join(",")
  const list = useMemo(() => urls, [urlKey])

  async function change(present: boolean, server: string) {
    const url = sanitizeRelayUrl(server)
    if (!url) return
    await run(
      account =>
        publishListChange({
          ...account,
          kind: EventKind.BlossomServerList,
          tag: [ServerTag, url],
          present,
          same: t => t[0] === ServerTag && sanitizeRelayUrl(t[1]) === url,
        }),
      present && newListPrompt,
    )
  }

  return {
    servers: list,
    addServer: (server: string) => change(true, server),
    removeServer: (server: string) => change(false, server),
    dialog,
  }
}
