# Muse image and video

> **English** · [简体中文](DETAIL.md)

Brings the image and video generation of [muse2api](https://github.com/czg86389-hub/muse2api) — or any gateway that speaks
the same endpoints — into DSH. The model calls three tools; results show up as cards: pictures inline, clips with a native
player.

![The video card](screenshot-video.png)

## Tools

| Tool | What it does |
|---|---|
| `muse_generate_image` | Text-to-image and reference-image editing. The picture becomes a durable DSH attachment and shows in the chat card; a reference switches the call to `/v1/images/edits`. References can be an absolute local path or a data URL / http(s) URL taken from the conversation. |
| `muse_generate_video` | Text-to-video and first-frame image-to-video. Submits the asynchronous task, polls to completion, returns the media URL the card plays. Accepts `duration`, `aspect_ratio`, `first_frame_url`. |
| `muse_configure` | Saves the service URL and API key and probes the connection (`/healthz` plus `/v1/models`). |

## Configuration

Defaults live in the bundle's `cordis.patch.yml`:

```yaml
config:
  baseUrl: http://127.0.0.1:18610
  apiKey: ''
  imageModel: muse-image
  videoModel: muse-video
  imageTimeoutMs: 300000
  videoTimeoutMs: 900000
```

Two ways to change it:

1. Ask the model to call `muse_configure` with `base_url` and `api_key`; it writes back through the profile config editor
   and verifies the connection.
2. Edit the plugin row config directly (`baseUrl` / `apiKey` / model names / timeouts). The environment variables
   `MUSE2API_BASE_URL`, `MUSE2API_KEY`, `MUSE2API_IMAGE_MODEL`, `MUSE2API_VIDEO_MODEL` work as a fallback.

## Usage

Say “draw a cat in the rain with Muse”, or “generate a 12-second vertical clip of dancers in the street”. The model picks the
tool; you can also call the tools by name.

## Limits

- Generation needs the gateway online with a usable backend account; when it is down the tool reports
  `muse2api is not reachable at …`.
- Clip length is a prompt-level constraint, not a hard API lock. The backend sometimes refuses and answers in prose only; the
  card then shows the failure reason and the backend's own words in red.
- Pictures become image attachments in the conversation history. When the current model route does not accept image input,
  the picture still renders in the card and the tool returns text plus a link.
- Clips play from the gateway's `/v1/media/…`; the gateway needs `Range` support for seeking (full-download playback still
  works without it).
- One video call waits at most `videoTimeoutMs` (15 minutes by default); on timeout the task id is returned so it can be
  queried later.
