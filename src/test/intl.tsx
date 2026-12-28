import { afterAll, mock } from "bun:test"
import { Fragment, type ReactNode } from "react"
import * as reactIntlModule from "react-intl"

const reactIntlReal = { ...reactIntlModule }

type Message = { defaultMessage: string; values?: Record<string, ReactNode> }

function fill(defaultMessage: string, values?: Record<string, ReactNode>) {
  return defaultMessage
    .split(/(\{\w+\})/)
    .map(part => <Fragment key={part}>{part.startsWith("{") ? values?.[part.slice(1, -1)] : part}</Fragment>)
}

function FormattedMessage({ defaultMessage, values }: Message) {
  return fill(defaultMessage, values)
}

const intl = { formatMessage: ({ defaultMessage }: Message) => defaultMessage }

export function stubReactIntl() {
  mock.module("react-intl", () => ({ ...reactIntlReal, FormattedMessage, useIntl: () => intl }))
  afterAll(() => {
    mock.module("react-intl", () => reactIntlReal)
  })
}
