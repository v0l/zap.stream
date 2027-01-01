import "./emoji-pack.css"
import { EventKind, NostrLink, type NostrEvent } from "@snort/system"
import { FormattedMessage } from "react-intl"

import { useLogin } from "@/hooks/login"
import useEmoji from "@/hooks/emoji"
import { safeMediaUrl } from "@/utils"
import { publishListChange } from "@/service/lists"
import { DefaultButton, WarningButton } from "./buttons"
import { newListPrompt, useListChange } from "./list-change"

export function EmojiPack({ ev }: { ev: NostrEvent }) {
  const login = useLogin()
  const { run, dialog } = useListChange()
  const link = NostrLink.fromEvent(ev)
  const name = link.id
  const emojis = useEmoji(login?.pubkey)
  const isUsed = emojis.find(e => e.author === link.author && e.name === link.id)
  const emoji = ev.tags.filter(e => e.at(0) === "emoji")

  async function toggleEmojiPack() {
    const tag = link.toEventTag()
    if (!tag) return
    await run(
      account => publishListChange({ ...account, kind: EventKind.EmojisList, tag, present: !isUsed }),
      !isUsed && newListPrompt,
    )
  }

  return (
    <div className="emoji-pack">
      <div className="emoji-pack-title">
        <h4>{name}</h4>
        {login?.pubkey &&
          (isUsed ? (
            <WarningButton onClick={toggleEmojiPack}>
              <FormattedMessage defaultMessage="Remove" id="G/yZLu" />
            </WarningButton>
          ) : (
            <DefaultButton onClick={toggleEmojiPack}>
              <FormattedMessage defaultMessage="Add" id="2/2yg+" />
            </DefaultButton>
          ))}
      </div>
      {dialog}
      <div className="emoji-pack-emojis">
        {emoji.map(e => {
          const [, name, image] = e
          const safeImage = safeMediaUrl(image)
          return (
            <div className="emoji-definition" key={name}>
              {safeImage && <img alt={name} className="custom-emoji" src={safeImage} referrerPolicy="no-referrer" />}
              <span className="emoji-name">{name}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
