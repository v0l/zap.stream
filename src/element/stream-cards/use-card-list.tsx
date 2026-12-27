import { useContext, useState } from "react"
import { FormattedMessage } from "react-intl"
import { removeUndefined } from "@snort/shared"
import { NostrLink, type NostrEvent, type TaggedNostrEvent } from "@snort/system"
import { SnortContext } from "@snort/system-react"

import { USER_CARDS } from "@/const"
import { useLogin } from "@/hooks/login"
import { publishListChange } from "@/service/replaceable"
import { DefaultButton, PrimaryButton } from "../buttons"
import Modal from "../modal"

interface CardListChange {
  change: (tags: Array<Array<string>>) => Array<Array<string>>
  publishFirst?: Array<NostrEvent>
  onPublished?: () => void
}

export function useCardList(shown: Array<TaggedNostrEvent>) {
  const system = useContext(SnortContext)
  const login = useLogin()
  const [unconfirmed, setUnconfirmed] = useState<CardListChange>()

  async function publish(request: CardListChange, createIfMissing = false) {
    const signer = login?.signer()
    if (!login || !signer) return
    const result = await publishListChange({
      system,
      signer,
      pubkey: login.pubkey,
      kind: USER_CARDS,
      change: request.change,
      publishFirst: request.publishFirst,
      tagsIfMissing: createIfMissing ? removeUndefined(shown.map(a => NostrLink.fromEvent(a).toEventTag())) : undefined,
    })
    setUnconfirmed(result.status === "no-list" ? request : undefined)
    if (result.status === "published") request.onPublished?.()
  }

  const confirmNewList = unconfirmed && (
    <Modal id="create-card-list" size="sm" showClose={false} onClose={() => setUnconfirmed(undefined)}>
      <p>
        <FormattedMessage defaultMessage="No card list found on your relays. Create a new one with this change?" />
      </p>
      <div className="flex justify-end gap-2">
        <DefaultButton onClick={() => setUnconfirmed(undefined)}>
          <FormattedMessage defaultMessage="Cancel" />
        </DefaultButton>
        <PrimaryButton onClick={() => publish(unconfirmed, true)}>
          <FormattedMessage defaultMessage="Create list" />
        </PrimaryButton>
      </div>
    </Modal>
  )

  return { publish, confirmNewList }
}
