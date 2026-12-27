import { useState } from "react"
import { unwrap } from "@snort/shared"
import { NostrLink, type TaggedNostrEvent } from "@snort/system"
import { Icon } from "../icon"
import { useLogin } from "@/hooks/login"
import { CARD } from "@/const"
import Modal from "../modal"
import type { NewCard } from "."
import { CardDialog } from "./new-card"
import { useCardList } from "./use-card-list"

interface AddCardProps {
  cards: TaggedNostrEvent[]
}

export function AddCard({ cards }: AddCardProps) {
  const login = useLogin()
  const { publish, confirmNewList } = useCardList(cards)
  const [open, setOpen] = useState(false)

  async function createCard({ title, image, link, content }: NewCard) {
    const pub = login?.publisher()
    if (pub) {
      const ev = await pub.generic(eb => {
        const d = String(Date.now())
        eb.kind(CARD).content(content).tag(["d", d])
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
      const cardTag = unwrap(NostrLink.fromEvent(ev).toEventTag())
      await publish({
        change: tags => [...tags, cardTag],
        publishFirst: [ev],
        onPublished: () => setOpen(false),
      })
    }
  }

  return (
    <>
      <button
        type="button"
        className="flex flex-col items-center justify-center bg-layer-1 rounded-xl gap-4 p-2 cursor-pointer"
        onClick={() => setOpen(true)}
      >
        <Icon name="plus" />
      </button>
      {open && (
        <Modal id="add-card" onClose={() => setOpen(false)}>
          <CardDialog onSave={createCard} onCancel={() => setOpen(false)} />
        </Modal>
      )}
      {confirmNewList}
    </>
  )
}
