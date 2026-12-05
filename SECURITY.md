# Security policy

## Supported versions

| Version | Supported |
|---|---|
| 1.x | yes |

## Reporting a vulnerability

Open a private security advisory on GitHub (Security → Advisories → Report a vulnerability) rather than a public issue when
the report includes a working exploit, a leaked credential, or a way to make the plugin send data to an unintended origin.

Please include:

- the plugin version and the DSH version;
- the configuration shape (`baseUrl`, whether an API key is set) with the key redacted;
- the failing call and the exact text the card or the tool result showed.

## Trust boundaries

| Input | Trusted? | Why it matters |
|---|---|---|
| Plugin row config / environment | yes | The user writes it; it names the only origin the plugin contacts. |
| Model tool arguments | **no** | A model can be steered by content it reads, so paths and URLs it supplies are validated. |
| Gateway responses | **no** | A gateway is a separate process (in principle a separate machine); its URLs, byte counts and error text are validated or escaped. |
| Chat transcript text | **no** | Rendered as text through React nodes, never as markup. |

## Implemented controls

- **Single origin, pinned to http(s).** Every request goes to `baseUrl`. A row config or environment value that is not an
  absolute `http(s)` URL falls back to the default origin, so a `file:` base URL cannot turn every call into a local read.
  No telemetry, analytics, CDN or third-party host appears in the code.
- **Credential containment.** The API key is read from the row config or the environment and sent only as an
  `Authorization: Bearer` header to `baseUrl`. The browser half never receives it, and it is not written to the session log.
- **Reference-image scheme allowlist.** `reference_image_url` / `first_frame_url` must be an absolute `http(s)` URL, or a
  base64 data URL of `image/png`, `image/jpeg`, `image/webp` or `image/gif`. `javascript:`, `file:`, `ftp:` and non-image data
  URLs are rejected before any network call.
- **Local reference allowlist.** `reference_image_path` / `first_frame_path` must be absolute, must end in `.png`, `.jpg`,
  `.jpeg`, `.webp` or `.gif`, and must be a regular file; the size is checked with `stat` *before* the read.
- **Size ceilings.** Reference images and gateway payloads are capped at 16 MiB each, whether they arrive as a data URL, an
  inline `b64_json`, or bytes fetched from the media URL. The `content-length` header is checked when present.
- **Returned-URL validation.** Media URLs taken from a gateway response pass the same `http(s)` check before they are fetched
  or shown.
- **Card link sanitizing.** `meta.url` reaches `<img src>`, `<video src>` and `<a href>` only after a `http(s)` or
  same-origin-path check.
- **No markup injection.** Both cards build React nodes; no `innerHTML`, no `dangerouslySetInnerHTML`, no `eval`.
- **Bounded waits.** Every network call is governed by `imageTimeoutMs` / `videoTimeoutMs` and honours the caller's abort
  signal, so a hung gateway does not pin the Host.

## What this policy covers

Covered:

- credential exposure (the API key reaching the session log, the browser, or a third-party origin);
- requests sent to an origin other than the configured `baseUrl`;
- untrusted content in a gateway response escaping the card into executable HTML;
- path traversal or size abuse through a media URL or a reference-image path.

Not covered:

- the gateway's own authentication and rate limiting — report those to the gateway project;
- content policy of the generation backend;
- anything that requires an attacker to already control the user's DSH profile, filesystem, or machine.

## Design notes

- The plugin declares no runtime dependencies. React comes from the DSH browser module table; the Host half uses the global
  `fetch` and Node built-ins only.
- `presentationMeta` is the only channel from `execute()` to the browser half, which keeps the model-facing text out of the
  render path entirely.
- A failed call persists no `presentationMeta`; the cards read the recorded result content instead. That is a correctness
  fallback, and it also means an error string is shown as plain text — never interpolated into markup.
