import { FormattedMessage } from "react-intl"
import { removeUndefined } from "@snort/shared"
import { NostrLink, type NostrEvent, type TaggedNostrEvent } from "@snort/system"

import { USER_CARDS } from "@/const"
import { publishListChange } from "@/service/lists"
import { useListChange } from "../list-change"

interface CardListOptions {
  publishFirst?: Array<NostrEvent>
  onPublished?: () => void
}

export function useCardList(shown: Array<TaggedNostrEvent>) {
  const { run, dialog } = useListChange()

  function change(
    edit: (tags: Array<Array<string>>) => Array<Array<string>>,
    { publishFirst, onPublished }: CardListOptions = {},
  ) {
    return run(
      async account => {
        const result = await publishListChange({
          ...account,
          kind: USER_CARDS,
          edit,
          publishFirst,
          fallbackTags: account.createIfMissing
            ? removeUndefined(shown.map(a => NostrLink.fromEvent(a).toEventTag()))
            : undefined,
        })
        if (result.status === "published") onPublished?.()
        return result
      },
      <FormattedMessage defaultMessage="No card list found on your relays. Create a new one with this change?" />,
    )
  }

  return { change, dialog }
}
