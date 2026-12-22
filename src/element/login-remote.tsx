import { useEffect, useRef, useState, type FormEvent } from "react"
import { FormattedMessage, useIntl } from "react-intl"

import { Login } from "@/login"
import { RemoteConnectRelay } from "@/const"
import {
  createNostrConnectRequest,
  loginWithRemote,
  RemoteLoginError,
  type RemoteLoginErrorKind,
} from "@/remote-signer"
import { PrimaryButton } from "./buttons"
import Copy from "./copy"
import QrCode from "./qr-code"

export function useRemoteErrorText() {
  const { formatMessage } = useIntl()
  return (e: unknown) => {
    const kind: RemoteLoginErrorKind = e instanceof RemoteLoginError ? e.kind : "refused"
    switch (kind) {
      case "invalid":
        return formatMessage({
          defaultMessage: "That is not a valid bunker URL. It should start with bunker:// and include a relay.",
        })
      case "timeout":
        return formatMessage({
          defaultMessage: "The signer did not answer in time. Open your signer app and try again.",
        })
      case "secret":
        return formatMessage({
          defaultMessage: "The signer rejected the connection secret. Copy a fresh bunker URL and try again.",
        })
      default:
        return formatMessage({ defaultMessage: "The signer refused the connection." })
    }
  }
}

export function RemoteLogin({ close }: { close: () => void }) {
  const { formatMessage } = useIntl()
  const errorText = useRemoteErrorText()
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [request, setRequest] = useState<ReturnType<typeof createNostrConnectRequest>>()
  const abort = useRef<AbortController>(undefined)

  useEffect(() => {
    const req = createNostrConnectRequest(RemoteConnectRelay)
    const ctl = new AbortController()
    abort.current = ctl
    setRequest(req)
    loginWithRemote(req.uri, req.inside, { signal: ctl.signal })
      .then(login => {
        Login.loginWithRemote(login)
        close()
      })
      .catch(e => {
        if (!ctl.signal.aborted) setError(errorText(e))
      })
    return () => ctl.abort()
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError("")
    setBusy(true)
    try {
      const login = await loginWithRemote(url.trim(), undefined)
      abort.current?.abort()
      Login.loginWithRemote(login)
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <label htmlFor="bunker-url" className="text-sm text-layer-4">
          <FormattedMessage defaultMessage="Bunker URL" />
        </label>
        <input
          id="bunker-url"
          type="password"
          autoComplete="off"
          placeholder={formatMessage({ defaultMessage: "bunker://..." })}
          value={url}
          onChange={e => setUrl(e.target.value)}
        />
        <PrimaryButton type="submit" disabled={busy || url.trim().length === 0} className="w-full !py-3 !text-base">
          {busy ? (
            <FormattedMessage defaultMessage="Waiting for signer..." />
          ) : (
            <FormattedMessage defaultMessage="Connect" />
          )}
        </PrimaryButton>
      </form>
      {request && (
        <div className="flex flex-col items-center gap-3">
          <p className="text-sm text-layer-4 text-center">
            <FormattedMessage defaultMessage="Or scan this with your signer app" />
          </p>
          <div className="max-w-full overflow-hidden rounded-xl bg-white">
            <QrCode data={request.uri} width={200} height={200} />
          </div>
          <Copy text={request.uri} maxSize={36} />
        </div>
      )}
      {error && <p className="text-sm text-warning bg-warning/10 rounded-xl px-3 py-2">{error}</p>}
    </div>
  )
}
