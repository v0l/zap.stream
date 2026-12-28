import { ExternalStore, unwrap } from "@snort/shared"
import {
  EventKind,
  EventPublisher,
  Nip7Signer,
  NostrLink,
  PrivateKeySigner,
  type ToNostrEventTag,
  UserState,
  type UserStateObject,
} from "@snort/system"
import {
  forgetRemoteSigner,
  type RemoteConnection,
  type RemoteLogin,
  adoptRemoteSigner,
  restoreRemoteSigner,
} from "./remote-signer"

export enum LoginType {
  Nip7 = "nip7",
  PrivateKey = "private-key",
  Nip46 = "nip46",
}

export interface LoginSession {
  type: LoginType
  pubkey: string
  privateKey?: string
  remote?: RemoteConnection
  state?: UserState<never>
  published?: Partial<Record<EventKind, Array<Array<string>>>>
  color?: string
  wallet?: {
    type: number
    data: string
  }
}

const SESSION_KEY = "session"

export class LoginStore extends ExternalStore<LoginSession | undefined> {
  #session?: LoginSession

  constructor() {
    super()
    const json = window.localStorage.getItem(SESSION_KEY)
    if (json) {
      try {
        this.#session = JSON.parse(json)
      } catch {
        window.localStorage.removeItem(SESSION_KEY)
      }
      if (this.#session) {
        let save = false
        this.#session.state = this.#makeState()
        //reset
        this.#session.type ??= LoginType.Nip7
        if ("cards" in this.#session) {
          delete this.#session.cards
          save = true
        }
        if ("emojis" in this.#session) {
          delete this.#session.emojis
          save = true
        }
        if ("follows" in this.#session) {
          delete this.#session.follows
          save = true
        }
        if ("muted" in this.#session) {
          delete this.#session.muted
          save = true
        }

        if (save) {
          this.#save()
        }
      }
    }
  }

  #makeState() {
    if (this.#session) {
      const ret = new UserState(
        this.#session.pubkey,
        undefined,
        this.#session.state as UserStateObject<never> | undefined,
      )
      ret.checkIsStandardList(EventKind.StorageServerList)
      ret.checkIsStandardList(EventKind.MuteList)
      ret.checkIsStandardList(EventKind.BlossomServerList)
      ret.on("change", () => {
        this.#save()
      })
      return ret
    }
  }

  loginWithPubkey(pk: string, type = LoginType.Nip7) {
    this.#session = {
      type,
      pubkey: pk,
    }
    this.#session.state = this.#makeState()
    this.#save()
  }

  loginWithPrivateKey(key: string) {
    const signer = new PrivateKeySigner(key)
    this.#session = {
      type: LoginType.PrivateKey,
      pubkey: signer.getPubKey(),
      privateKey: signer.privateKey,
    }
    this.#session.state = this.#makeState()
    this.#save()
  }

  loginWithRemote(login: RemoteLogin) {
    const remote = { url: login.url, clientKey: login.clientKey }
    adoptRemoteSigner(login.pubkey, remote, login.signer)
    this.#session = {
      type: LoginType.Nip46,
      pubkey: login.pubkey,
      remote,
    }
    this.#session.state = this.#makeState()
    this.#save()
  }

  logout() {
    if (this.#session?.type === LoginType.Nip46 && this.#session.remote) {
      forgetRemoteSigner(this.#session.pubkey, this.#session.remote)
    }
    const state = this.#session?.state
    if (state instanceof UserState) {
      state.off("change")
      state.destroy()
    }
    this.#session = undefined
    this.#save()
  }

  takeSnapshot() {
    return this.#session ? { ...this.#session } : undefined
  }

  setPublishedList(pubkey: string, kind: EventKind, entries: Array<Array<string>>) {
    if (this.#session?.pubkey !== pubkey) return
    this.#session.published = { ...this.#session.published, [kind]: entries }
    this.#save()
  }

  setColor(color: string) {
    if (!this.#session) return
    this.#session.color = color
    this.#save()
  }

  update(fn: (s: LoginSession) => void) {
    if (!this.#session) return
    fn(this.#session)
    this.#save()
  }

  #save() {
    if (this.#session) {
      const ses = { ...this.#session } as Record<string, unknown>
      delete ses.published
      if (this.#session.state instanceof UserState) {
        ses.state = this.#session.state.serialize()
      }
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(ses))
    } else {
      window.localStorage.removeItem(SESSION_KEY)
    }
    this.notifyChange()
  }
}

export function getList(session: LoginSession | undefined, kind: EventKind): Array<ToNostrEventTag> {
  const published = session?.published?.[kind]
  if (published) return NostrLink.fromAllTags(published)
  if (kind === EventKind.MuteList) return session?.state?.muted ?? []
  return session?.state?.getList(kind) ?? []
}

export function getFollows(session: LoginSession | undefined) {
  const published = session?.published?.[EventKind.ContactList]
  if (published) return published.filter(t => t[0] === "p").map(t => t[1])
  return session?.state?.follows ?? []
}

export function getPublisher(session: LoginSession) {
  const signer = getSigner(session)
  if (signer) {
    return new EventPublisher(signer, session.pubkey)
  }
}

export function getSigner(session: LoginSession) {
  switch (session?.type) {
    case LoginType.Nip7: {
      return new Nip7Signer()
    }
    case LoginType.PrivateKey: {
      return new PrivateKeySigner(unwrap(session.privateKey))
    }
    case LoginType.Nip46: {
      if (session.remote) {
        return restoreRemoteSigner(session.pubkey, session.remote)
      }
    }
  }
}

export const Login = new LoginStore()
