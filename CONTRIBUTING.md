# Contributing

Thanks for taking the time to improve this plugin.

## Setup

```bash
git clone https://github.com/yangyi-student/dsh-plugin-muse2api-media.git
cd dsh-plugin-muse2api-media
npm run check
npm test
```

There is nothing to install: the plugin has no dependencies. `npm test` runs against a fake Cordis context, so no DSH
instance and no media gateway are needed.

To try the real thing, link the checkout into a DSH profile:

```bash
cd ~/.dsh/profiles/desktop
pnpm add link:/absolute/path/to/dsh-plugin-muse2api-media
```

add `dsh-plugin-muse2api-media` to `dsh.profile.bundles` in that profile's `package.json`, then restart DSH.

## What CI checks

`npm run check` parses both halves with `node --check`; `npm test` asserts the manifest invariants that break silently:

- `package.json` name, the `window.__ModuleLoader__` id in `client.js`, and the row `name` in `cordis.patch.yml` agree;
- every path listed in `files` exists;
- `apply()` registers exactly the documented tools with JSON-Schema-valid parameters;
- config resolution honours row values, defaults, and the environment fallback.

## Rules that keep the plugin honest

1. **The card does not parse the model-facing text.** `presentationMeta` is the only channel from `execute()` to the browser
   half. Anything the card needs must be in `presentationMeta`.
2. **A failed call still renders.** `presentationMeta` is not persisted for failed calls, so both cards must fall back to the
   recorded result content.
3. **No new runtime dependencies.** React comes from the DSH browser module table; the Host half uses global `fetch`.
4. **One origin.** The plugin talks only to the configured `baseUrl`. No telemetry, no CDN, no analytics.
5. **Error text is surfaced verbatim.** Service errors reach the user unchanged — do not rewrite them into generic messages.
6. **Bilingual UI.** Every user-facing string goes through the `picker()` helper or the locale files.
7. **Model input is untrusted.** Any new argument that names a path, a URL or a byte count goes through the validators at the
   top of `index.js` (`httpUrl`, `referenceImage`, `fileToDataUrl`) and gets a test that proves the rejection. The card side
   funnels every URL through `safeUrl`.

## Commits and pull requests

- Conventional-ish prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) keep the changelog easy to generate.
- Update `CHANGELOG.md` under `## [Unreleased]` for anything a user would notice.
- Keep pulls small and focused; a PR that changes both halves should explain the card behaviour it produces.

## Reporting bugs

Include the DSH version, the gateway version, the exact tool call, and the failure text the card displayed. Redact API keys
and media URLs before posting.
