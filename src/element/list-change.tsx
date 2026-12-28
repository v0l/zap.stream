import { type ReactNode, useContext, useState } from "react"
import type { EventSigner, SystemInterface } from "@snort/system"
import { SnortContext } from "@snort/system-react"
import { FormattedMessage } from "react-intl"

import { useLogin } from "@/hooks/login"
import { Login } from "@/login"
import type { ListChangeResult } from "@/service/lists"
import { DefaultButton, PrimaryButton } from "./buttons"
import Modal from "./modal"

interface Account {
  system: SystemInterface
  signer: EventSigner
  pubkey: string
  createIfMissing: boolean
}

export function useListChange() {
  const login = useLogin()
  const system = useContext(SnortContext)
  const [problem, setProblem] = useState<{ prompt?: ReactNode; create?: () => void }>()

  async function run(
    publish: (account: Account) => Promise<ListChangeResult>,
    createPrompt?: ReactNode,
    createIfMissing = false,
  ) {
    const signer = login?.signer()
    if (!login || !signer) return
    setProblem(undefined)
    try {
      const result = await publish({ system, signer, pubkey: login.pubkey, createIfMissing })
      if (result.status === "published") {
        Login.setPublishedList(result.event.pubkey, result.event.kind, result.entries)
      } else if (result.status === "no-list" && createPrompt) {
        setProblem({ prompt: createPrompt, create: () => run(publish, createPrompt, true) })
      } else {
        setProblem({})
      }
    } catch (e) {
      console.error(e)
      setProblem({})
    }
  }

  const close = () => setProblem(undefined)
  const dialog = problem && (
    <Modal id="list-change" size="sm" showClose={false} onClose={close}>
      <p>
        {problem.prompt ?? (
          <FormattedMessage defaultMessage="Your list could not be updated, so nothing was changed." />
        )}
      </p>
      <div className="flex justify-end gap-2">
        <DefaultButton onClick={close}>
          {problem.create ? <FormattedMessage defaultMessage="Cancel" /> : <FormattedMessage defaultMessage="Close" />}
        </DefaultButton>
        {problem.create && (
          <PrimaryButton onClick={problem.create}>
            <FormattedMessage defaultMessage="Create list" />
          </PrimaryButton>
        )}
      </div>
    </Modal>
  )

  return { run, dialog }
}

export const newListPrompt = (
  <FormattedMessage defaultMessage="No list found on your relays. Create a new one with just this entry?" />
)
