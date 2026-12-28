import { NostrLink } from "@snort/system"
import { FormattedMessage } from "react-intl"

import { useLogin } from "@/hooks/login"
import { getFollows } from "@/login"
import { publishFollowChange } from "@/service/contacts"
import { NostrPrefix } from "@snort/shared"
import { DefaultButton } from "./buttons"
import { Icon } from "./icon"
import { useListChange } from "./list-change"

export function LoggedInFollowButton({ link, hideWhenFollowing }: { link: NostrLink; hideWhenFollowing?: boolean }) {
  const login = useLogin()
  const { run, dialog } = useListChange()
  if (!login?.state) return

  const follows = getFollows(login)
  const isFollowing = follows.includes(link.id)

  const change = (follow: boolean) =>
    run(
      account => publishFollowChange({ ...account, target: link.id, follow, fallbackFollows: follows }),
      follow && (
        <FormattedMessage defaultMessage="No follow list found on your relays. Create a new one with just this follow?" />
      ),
    )

  if (isFollowing && hideWhenFollowing) return
  return (
    <>
      <DefaultButton onClick={() => change(!isFollowing)}>
        {isFollowing ? (
          <FormattedMessage defaultMessage="Unfollow" />
        ) : (
          <>
            <Icon name="plus" size={20} />
            <FormattedMessage defaultMessage="Follow" />
          </>
        )}
      </DefaultButton>
      {dialog}
    </>
  )
}

export function FollowButton({ pubkey, hideWhenFollowing }: { pubkey: string; hideWhenFollowing?: boolean }) {
  const login = useLogin()
  const link = new NostrLink(NostrPrefix.PublicKey, pubkey)
  return login?.pubkey ? <LoggedInFollowButton link={link} hideWhenFollowing={hideWhenFollowing} /> : null
}
