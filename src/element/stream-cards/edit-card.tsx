import { CARD } from "@/const"
import { useLogin } from "@/hooks/login"
import type { TaggedNostrEvent } from "@snort/system"
import { SnortContext } from "@snort/system-react"
import { useContext, useState } from "react"
import { useIntl, FormattedMessage } from "react-intl"
import { DefaultButton } from "../buttons"
import Modal from "../modal"
import { CardDialog } from "./new-card"
import type { CardType } from "."
import { useCardList } from "./use-card-list"

interface EditCardProps {
  card: CardType
  address: string
  cards: TaggedNostrEvent[]
}

export function EditCard({ card, address, cards }: EditCardProps) {
  const system = useContext(SnortContext)
  const login = useLogin()
  const [open, setOpen] = useState(false)
  const { publish, confirmNewList } = useCardList(cards)
  const { formatMessage } = useIntl()

  async function editCard({ title, image, link, content }: CardType) {
    const pub = login?.publisher()
    if (pub) {
      const ev = await pub.generic(eb => {
        eb.kind(CARD).content(content).tag(["d", card.identifier])
        if (title && title?.length > 0) {
          eb.tag(["title", title])
        }
        if (image && image?.length > 0) {
          eb.tag(["image", image])
        }
        if (link && link?.length > 0) {
          eb.tag(["r", link])
        }
        return eb
      })
      console.debug(ev)
      await system.BroadcastEvent(ev)
      setOpen(false)
    }
  }

  async function onCancel() {
    await publish({
      change: tags => tags.filter(t => !(t[0] === "a" && t[1] === address)),
      onPublished: () => setOpen(false),
    })
  }

  return (
    <>
      <DefaultButton onClick={() => setOpen(true)}>
        <FormattedMessage defaultMessage="Edit" id="wEQDC6" />
      </DefaultButton>
      {open && (
        <Modal id="edit-stream-card" onClose={() => setOpen(false)}>
          <CardDialog
            header={formatMessage({ defaultMessage: "Edit", id: "wEQDC6" })}
            cta={formatMessage({ defaultMessage: "Save", id: "jvo0vs" })}
            cancelCta={formatMessage({ defaultMessage: "Delete", id: "K3r6DQ" })}
            card={card}
            onSave={editCard}
            onCancel={onCancel}
          />
        </Modal>
      )}
      {confirmNewList}
    </>
  )
}
