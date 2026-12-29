import type { TaggedNostrEvent } from "@snort/system"
import classNames from "classnames"
import { FormattedDate, FormattedMessage, useIntl } from "react-intl"
import { streamKey } from "@/hooks/current-stream-feed"
import { extractStreamInfo } from "@/utils"

export function DashboardStreamPicker({
  streams,
  current,
  onSelect,
}: {
  streams: Array<TaggedNostrEvent>
  current: string
  onSelect: (stream: string) => void
}) {
  const { formatMessage } = useIntl()
  if (streams.length < 2) return null
  const label = formatMessage({ defaultMessage: "Live streams ({n})" }, { n: streams.length })

  return (
    <section aria-label={label} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0">
      <span className="text-sm font-semibold shrink-0">{label}</span>
      <div className="flex flex-col sm:flex-row gap-2 min-w-0 sm:overflow-x-auto">
        {streams.map(ev => {
          const key = streamKey(ev)
          const { title, starts } = extractStreamInfo(ev)
          return (
            <button
              key={key}
              type="button"
              title={title}
              aria-pressed={key === current}
              onClick={() => onSelect(key)}
              className={classNames(
                "flex flex-col items-start text-left min-w-0 sm:min-w-48 sm:max-w-xs px-4 py-2 rounded-xl border bg-layer-1 hover:opacity-80",
                key === current ? "border-primary" : "border-transparent",
              )}
            >
              <span className="font-semibold break-words sm:truncate max-w-full">
                {title || <FormattedMessage defaultMessage="Untitled stream" />}
              </span>
              {starts && (
                <span className="text-sm text-layer-4">
                  <FormattedDate value={Number(starts) * 1000} dateStyle="medium" timeStyle="short" />
                </span>
              )}
            </button>
          )
        })}
      </div>
    </section>
  )
}
