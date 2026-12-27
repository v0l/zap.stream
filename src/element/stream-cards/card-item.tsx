import { useDrag, useDrop } from "react-dnd"
import { unwrap } from "@snort/shared"
import { NostrLink, type TaggedNostrEvent } from "@snort/system"
import type { CardItem } from "."
import { findTag } from "@/utils"
import { EditCard } from "./edit-card"
import { CardPreview } from "./preview"
import { useCardList } from "./use-card-list"

interface CardProps {
  canEdit?: boolean
  ev: TaggedNostrEvent
  cards: TaggedNostrEvent[]
}
export function Card({ canEdit, ev, cards }: CardProps) {
  const { publish, confirmNewList } = useCardList(cards)
  const address = unwrap(NostrLink.fromEvent(ev).toEventTag())[1]
  const evCard = {
    title: findTag(ev, "title") || findTag(ev, "subject"),
    image: findTag(ev, "image"),
    link: findTag(ev, "r"),
    content: ev.content,
    identifier: unwrap(findTag(ev, "d")),
  }
  const [style, dragRef] = useDrag(
    () => ({
      type: "card",
      item: { address },
      collect: monitor => {
        const isDragging = monitor.isDragging()
        return {
          opacity: isDragging ? 0.1 : 1,
          cursor: !canEdit ? "auto" : isDragging ? "grabbing" : "grab",
        }
      },
    }),
    [canEdit, evCard],
  )

  const [dropStyle, dropRef] = useDrop(
    () => ({
      accept: "card",
      canDrop: () => {
        return Boolean(canEdit)
      },
      collect: monitor => {
        const isOvering = monitor.isOver({ shallow: true })
        return {
          opacity: isOvering ? 0.3 : 1,
          animation: isOvering ? "shake 0.1s 3" : "",
        }
      },
      drop(item) {
        const dragged = (item as CardItem).address
        if (dragged === address) {
          return
        }
        publish({
          change: tags => {
            const from = tags.find(t => t[0] === "a" && t[1] === dragged)
            const to = tags.find(t => t[0] === "a" && t[1] === address)
            if (!from || !to) return tags
            return tags.map(t => (t === to ? from : t === from ? to : t))
          },
        })
      },
    }),
    [canEdit, address, publish],
  )

  const card = (
    <CardPreview
      ref={node => {
        dropRef(node)
      }}
      {...evCard}
      style={dropStyle}
    />
  )
  if (canEdit) {
    return (
      <>
        <div
          ref={node => {
            dragRef(node)
          }}
          style={style}
        >
          {card}
          <EditCard card={evCard} address={address} cards={cards} />
        </div>
        {confirmNewList}
      </>
    )
  }
  return card
}
