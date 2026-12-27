import { useContext, useState } from "react"
import { NostrLink } from "@snort/system"
import { SnortContext } from "@snort/system-react"
import { FormattedMessage } from "react-intl"

import { useLogin } from "@/hooks/login"
import { DefaultButton, PrimaryButton } from "./buttons"
import { Icon } from "./icon"
import Modal from "./modal"
import { NostrPrefix } from "@snort/shared"
import { publishFollowChange } from "@/service/contacts"

export function LoggedInFollowButton({ link, hideWhenFollowing }: { link: NostrLink; hideWhenFollowing?: boolean }) {
  const login = useLogin()
  const system = useContext(SnortContext)
  const [confirmFor, setConfirmFor] = useState<string>()
  const [followed, setFollowed] = useState<string>()
  if (!login?.state) return

  const follows = login.state.follows ?? []
  const isFollowing = follows.includes(link.id) || followed === link.id

  async function change(follow: boolean, createIfMissing = false) {
    const signer = login?.signer()
    if (!login || !signer) return
    const result = await publishFollowChange({
      system,
      signer,
      pubkey: login.pubkey,
      target: link.id,
      follow,
      fallbackFollows: follows,
      createIfMissing,
    })
    setConfirmFor(follow && result.status === "no-list" ? link.id : undefined)
    if (result.status !== "published") return
    setFollowed(follow ? link.id : undefined)
    if (follow) {
      login.state?.follow(link)
    } else {
      login.state?.unfollow(link)
    }
  }

  const unfollow = () => change(false)
  const follow = () => change(true)

  if (isFollowing && hideWhenFollowing) return
  return (
    <>
      <DefaultButton onClick={isFollowing ? unfollow : follow}>
        {isFollowing ? (
          <FormattedMessage defaultMessage="Unfollow" />
        ) : (
          <>
            <Icon name="plus" size={20} />
            <FormattedMessage defaultMessage="Follow" />
          </>
        )}
      </DefaultButton>
      {confirmFor === link.id && (
        <Modal id="create-follow-list" size="sm" showClose={false} onClose={() => setConfirmFor(undefined)}>
          <p>
            <FormattedMessage defaultMessage="No follow list found on your relays. Create a new one with just this follow?" />
          </p>
          <div className="flex justify-end gap-2">
            <DefaultButton onClick={() => setConfirmFor(undefined)}>
              <FormattedMessage defaultMessage="Cancel" />
            </DefaultButton>
            <PrimaryButton onClick={() => change(true, true)}>
              <FormattedMessage defaultMessage="Create list" />
            </PrimaryButton>
          </div>
        </Modal>
      )}
    </>
  )
}

export function FollowButton({ pubkey, hideWhenFollowing }: { pubkey: string; hideWhenFollowing?: boolean }) {
  const login = useLogin()
  const link = new NostrLink(NostrPrefix.PublicKey, pubkey)
  return login?.pubkey ? <LoggedInFollowButton link={link} hideWhenFollowing={hideWhenFollowing} /> : null
}
