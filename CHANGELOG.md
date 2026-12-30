# Changelog

## 0.6.0 (2026-12-30)

Changes since 0.5.0.

### New

- Redesigned site: home page with a featured stream and zap feed, and new stream, profile, category, dashboard, wallet, settings, widgets, login, signup, onboarding and not found pages.
- Pages are rendered on the server.
- Sign in with a remote signer (NIP-46, `bunker://`).
- Schedule shows on reusable stream keys.
- Bring Twitch, YouTube and Kick chat into your stream chat.
- Find and choose streaming providers, each with its own page, ping times and live stream metrics.
- Set up Nostr Wallet Connect with your provider.
- Game details on streams, and the stream host is shown.
- Chat date separators.
- The chat widget can fade out old messages.
- Videos pages mix channels.
- Short links for live streams.
- YouTube links work as stream recordings.
- USD value next to stream earnings.
- Images are compressed.
- Privacy policy and account deletion pages.

### Fixed

- Zap alerts: zaps from other relays are picked up, alerts no longer stall after a new stream or a late receipt, muted senders are hidden, and text to speech voices load properly.
- Player: switching streams works, mobile and fullscreen fill the screen, and autoplay falls back to muted.
- Chat: reconnects and reloads old messages reliably, and badges are back.
- Following, mute, card and other list changes no longer overwrite your existing list.
- Dashboard: you can choose between several live streams, and times show in full.
- Login state, profile editing, uploads and many smaller problems.
- Crashes show an error page with a reload button.

### Security

- Event signatures from relays are verified.
- Withdrawal and zap invoice amounts are checked before payment, and LNURL limits are enforced.
- Media links from events must use HTTPS.
- Recorded segments are checked against their hashes and size limits.
- Security headers on the production site.

### For developers

- The API client is now its own package, `@zap.stream/api`.
- The project builds with bun instead of yarn, on newer React Router, React Intl and TypeScript.
- Docker base images are pinned, and CI runs tests.
