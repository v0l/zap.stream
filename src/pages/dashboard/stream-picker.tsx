import type { TaggedNostrEvent } from "@snort/system"
import { FormattedMessage, useIntl } from "react-intl"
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
  const { formatDate, formatMessage } = useIntl()
  if (streams.length < 2) return null

  return (
    <label className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
      <span className="text-sm font-semibold shrink-0">
        <FormattedMessage defaultMessage="Live streams ({n})" values={{ n: streams.length }} />
      </span>
      <select
        className="w-full sm:w-auto sm:max-w-xl min-w-0 truncate"
        value={current}
        onChange={e => onSelect(e.target.value)}
      >
        {streams.map(ev => {
          const { title, starts } = extractStreamInfo(ev)
          return (
            <option key={streamKey(ev)} value={streamKey(ev)}>
              {title || formatMessage({ defaultMessage: "Untitled stream" })}
              {starts
                ? ` (${formatDate(Number(starts) * 1000, { dateStyle: "medium", timeStyle: "short" })})`
                : ""}
            </option>
          )
        })}
      </select>
    </label>
  )
}
