import { FormattedMessage } from "react-intl"
import { EventKind, NostrLink } from "@snort/system"

import { useLogin } from "@/hooks/login"
import { getList } from "@/login"
import { publishListChange } from "@/service/lists"
import { DefaultButton } from "./buttons"
import { newListPrompt, useListChange } from "./list-change"

export function useMute(pubkey: string) {
  const login = useLogin()
  const { run, dialog } = useListChange()
  const link = NostrLink.publicKey(pubkey)

  const change = (present: boolean) =>
    run(
      account =>
        publishListChange({ ...account, kind: EventKind.MuteList, tag: ["p", pubkey], present, encrypted: true }),
      present && newListPrompt,
    )

  return {
    isMuted: getList(login, EventKind.MuteList).some(a => a.equals(link)),
    mute: () => change(true),
    unmute: () => change(false),
    dialog,
  }
}

export function LoggedInMuteButton({ pubkey }: { pubkey: string }) {
  const { isMuted, mute, unmute, dialog } = useMute(pubkey)

  return (
    <>
      <DefaultButton onClick={() => (isMuted ? unmute() : mute())}>
        {isMuted ? (
          <FormattedMessage defaultMessage="Unmute" id="W9355R" />
        ) : (
          <FormattedMessage defaultMessage="Mute" id="x82IOl" />
        )}
      </DefaultButton>
      {dialog}
    </>
  )
}

export function MuteButton({ pubkey }: { pubkey: string }) {
  const login = useLogin()
  return login?.pubkey ? <LoggedInMuteButton pubkey={pubkey} /> : null
}
