<div align="center">

<sub>**English** · [简体中文](README.zh.md)</sub>

# dsh-plugin-muse2api-media

**Image and video generation for DeepSeek Harness — real chat cards, not bare links.**

[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-43853d.svg)](package.json)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-0.2.2--rc.5-4B5563.svg)](https://harness.deepseek.com)
[![muse2api](https://img.shields.io/badge/muse2api-1.6.12-6366F1.svg)](https://github.com/czg86389-hub/muse2api)
[![Tests](https://img.shields.io/badge/tests-20%20passing-2ea44f.svg)](test/manifest.test.js)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](CONTRIBUTING.md)

[Quick start](#quick-start) · [Tools](#tools) · [Configuration](#configuration) · [Backend contract](#backend-contract) · [How it works](#how-it-works) · [Security](#security-posture) · [FAQ](#troubleshooting)

</div>

![A generated 12-second clip playing inline in the chat card](docs/screenshot-video.png)

## Why this exists

A tool that returns a URL is not a result. This bundle makes generated media *land*:

| | |
|---|---|
| 🖼️ **Pictures are pictures** | The image is committed to the durable DSH attachment store, renders inline, and reaches the model on later turns when the route accepts image input. |
| 🎬 **Clips actually play** | The card holds a native `<video controls>` player with seeking, volume and fullscreen — the card, not a markdown link. |
| 🪄 **References go both ways** | Edit an attached picture or animate it as a first frame: a local path, a data URL, or an http URL. |
| 🧯 **Failures are visible** | A refused generation shows the gateway's own words in red instead of spinning forever. |

## Which projects this is built for

This plugin is a companion for two specific pieces of open software. It extends the first and drives the second:

| Target | Version tested | Role |
|---|---|---|
| **[DeepSeek Harness](https://harness.deepseek.com)** (`@deepseek-ai/dsh-*`) | `0.2.2-rc.5` | The host application. It supplies the tool registry (`ctx.tools.register`), the `tool.call.toolview` slot system, and the chat UI this bundle renders into. |
| **[czg86389-hub/muse2api](https://github.com/czg86389-hub/muse2api)** | `1.6.12` | The open-source OpenAI-compatible gateway for Muse.ai that the tools call: `/v1/images/generations`, `/v1/images/edits`, `/v1/videos`, `/v1/media/…`. |

`dsh-plugin-muse2api-media` lives in its own repository. It is not part of, and needs no fork of, either project: DSH loads
it as an ordinary profile bundle, and muse2api only sees normal HTTP requests. Any other gateway that implements the
[backend contract](#backend-contract) works in place of muse2api.

## Quick start

**1 · Get the gateway running.** Install [muse2api](https://github.com/czg86389-hub/muse2api), import an account through its
admin page, and note the URL (`http://127.0.0.1:18610`) and the `m2a_…` API key.

**2 · Link the plugin into a DSH profile.**

```bash
git clone https://github.com/yangyi-student/dsh-plugin-muse2api-media.git
cd ~/.dsh/profiles/desktop
pnpm add link:/absolute/path/to/dsh-plugin-muse2api-media
```

Add `"dsh-plugin-muse2api-media"` to `dsh.profile.bundles` in that profile's `package.json`, then restart DSH. (Or install the
package through the DSH plugin manager and enable it.)

**3 · Point it at the gateway.** Ask the agent:

> point the Muse tools at `http://127.0.0.1:18610` with key `m2a_…`

It calls `muse_configure`, which writes the values back through the profile config editor and verifies `/healthz` and
`/v1/models`. Then simply ask for media:

> draw a cat sitting in the rain, 16:9
>
> generate a 12-second vertical clip of a couple dancing at dusk

## Tools

| Tool | What it does | Reference input |
|---|---|---|
| `muse_generate_image` | Text-to-image and reference-image editing. The picture becomes a durable DSH attachment and renders inline. | `reference_image_path` · `reference_image_url` |
| `muse_generate_video` | Text-to-video and first-frame image-to-video. Submits the task, polls to completion, plays it in the card. | `first_frame_path` · `first_frame_url` |
| `muse_configure` | Persists `baseUrl` / `apiKey` and verifies the connection. | — |

The video tool also takes `duration` (seconds) and `aspect_ratio` (`9:16`, `16:9`). The image tool takes an optional `size`.

### Card states

| State | Image card | Video card |
|---|---|---|
| Running | “Generating image…” | “Generating video…” |
| Success | inline picture · `W×H` · prompt · **Open original** | `<video controls>` · prompt · size · duration · **Open video** |
| Failure | red **Image generation failed** + the gateway's message | red **Video generation failed** + the gateway's message |

A failed call persists no `presentationMeta`, so both cards fall back to the recorded result content and show what the gateway
said. Without that fallback, a failed call would sit on “Generating…” with no end.

## Configuration

<details>
<summary><b>Defaults shipped in <code>cordis.patch.yml</code></b></summary>

```yaml
config:
  baseUrl: http://127.0.0.1:18610   # trailing slashes are trimmed
  apiKey: ''                        # m2a_… ; empty means "no auth header"
  imageModel: muse-image            # forwarded to the gateway verbatim
  videoModel: muse-video
  imageTimeoutMs: 300000            # 5 min
  videoTimeoutMs: 900000            # 15 min
```

</details>

Three ways to change it, in order of convenience:

1. **Ask the agent** — it calls `muse_configure` with `base_url` / `api_key`, which writes through the profile config editor
   and verifies the result.
2. **Edit the plugin row** in the DSH plugin settings page.
3. **Environment fallback**, used only when the row config leaves a field empty: `MUSE2API_BASE_URL`, `MUSE2API_KEY`,
   `MUSE2API_IMAGE_MODEL`, `MUSE2API_VIDEO_MODEL`.

A hand-written profile row lives in [`examples/profile-row.yml`](examples/profile-row.yml).

## How it works

```mermaid
flowchart LR
  M[Model] -- tool call --> H["Host half<br/>index.js"]
  H -- "HTTP + Bearer" --> G["muse2api<br/>gateway"]
  G -- "bytes / task state" --> H
  H -- "presentationMeta" --> C["Browser half<br/>client.js"]
  C -- "tool.call.toolview" --> K[Chat card]
```

- **Host half** (`index.js`) registers three raw JSON-Schema tools on `ctx.tools.register` — the same shape an MCP server
  registers, because `@deepseek-ai/dsh-tools` is not resolvable from a profile-installed bundle. It stores pictures through
  `ctx.get('attachments')`.
- **Browser half** (`client.js`) is a lazy factory registered into `window.__ModuleLoader__` under the package name, then into
  the `tool.call.toolview` slot keyed by tool name. It renders React nodes only — no DOM injected outside its slot.
- **`presentationMeta`** is the single channel from `execute()` to the card. The card reads nothing from the model-facing text.

## Backend contract

Point `baseUrl` at anything that speaks this subset. JSON over HTTP, optional `Authorization: Bearer <apiKey>`.

| Call | Request | Response the plugin reads |
|---|---|---|
| `POST /v1/images/generations` | `{model, prompt, response_format:"url", size?}` | `{data:[{url}]}` or `{data:[{b64_json}]}` |
| `POST /v1/images/edits` | `{model, prompt, response_format:"url", image:"data:image/…;base64,…"}` | same as above |
| `POST /v1/videos` | `{model, prompt, duration?, aspect_ratio?, image?}` | `{id}` (or `task_id`), optional `status` |
| `GET /v1/videos/{id}` | — | `{status:"queued"\|"running"\|"completed"\|"failed", url}` (`result.url` and `video.url` also accepted) |
| `GET /v1/media/{name}` | — | raw bytes, correct `Content-Type`; `Range` (206) support makes the player seekable |
| `GET /healthz` | — | `200` when the gateway is up |
| `GET /v1/models` | — | used only to tell “key rejected” from “service down” |

## Security posture

- **One origin.** The plugin talks only to `baseUrl`. No telemetry, no analytics, no CDN, no third-party requests.
- **The key stays on the Host.** It is read from the row config or the environment and sent only as an `Authorization`
  header; the browser half never sees it, and it does not reach the session log.
- **The origin is pinned to http(s).** A `baseUrl` that is not an absolute `http(s)` URL falls back to the default, so a
  `file:` value cannot turn every request into a local read.
- **Reference images are bounded.** A data URL must be a base64 `png`/`jpeg`/`webp`/`gif` and at most 16 MiB; a local path
  must be absolute, carry one of those four extensions, be a regular file, and stay under the same cap *before* it is read.
- **URLs are scheme-checked.** A reference, a returned media URL and a card link must be `http(s)` (or a same-origin path);
  `javascript:`, `file:` and friends are rejected before they reach `fetch`, `src` or `href`.
- **Gateway payloads are bounded.** Inline base64 and downloaded bytes are capped, so a hostile or broken gateway cannot
  exhaust the Host process.

Details and the reporting path are in [SECURITY.md](SECURITY.md).

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `muse2api is not reachable at …` | wrong `baseUrl`, service down, firewall | `curl <baseUrl>/healthz`; re-run `muse_configure` |
| `muse2api 401 …` | key missing or rejected | set `apiKey` / `MUSE2API_KEY` |
| `reference_image_url must use http or https` | a `javascript:` / `file:` value reached the tool | pass a real URL or a data URL |
| `reference_image_path must end in …` | not a png/jpeg/webp/gif | convert the picture first |
| Card stuck on “Generating…” with no end | an older build without the failure fallback | upgrade to `1.0.0`+ |
| Video plays but seeking does nothing | the gateway answers `/v1/media/…` without `Range` | enable `Range` on the gateway, or accept full-download playback |
| Model answers in prose instead of calling a tool | the route does not advertise tools | pick a tool-capable model for the session |

## Development

```bash
npm run check     # node --check on both halves
npm test          # node --test: manifest invariants, tool registry, validators, config resolution
npm run pack:check
```

The suite runs against a fake Cordis context and a stubbed `fetch`, so no DSH instance and no gateway are needed. CI runs the
same three commands on Linux with Node 20, 22 and 24. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request —
it lists the invariants that keep the cards honest.

## License

[MIT](LICENSE) © yangyi-student

<div align="center">

If this bundle saved you from a wall of dead links, a ⭐ helps other people find it.

<sub>Read this in [简体中文](README.zh.md)</sub>

</div>
