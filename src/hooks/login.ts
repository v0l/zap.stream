import { EventKind } from "@snort/system"
import { useMemo, useSyncExternalStore } from "react"
import { mutedPubkeys } from "./muted-pubkeys"

import { getFollows, getList, getPublisher, getSigner, Login, type LoginSession } from "@/login"

export function useLogin() {
  const session = useSyncExternalStore(
    c => Login.hook(c),
    () => Login.snapshot(),
    () => undefined,
  )
  return useMemo(() => {
    if (!session) return
    return {
      ...session,
      publisher: () => {
        return getPublisher(session)
      },
      signer: () => {
        return getSigner(session)
      },
      update: (fn: (s: LoginSession) => void) => {
        Login.update(fn)
      },
    }
  }, [session])
}

export function useFollows() {
  const login = useLogin()
  return useMemo(() => new Set(getFollows(login)), [login])
}

export function useMutedPubkeys() {
  const login = useLogin()
  return useMemo(() => mutedPubkeys(getList(login, EventKind.MuteList)), [login])
}
