# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-12-06

First public release.

### Added

- `muse_generate_image`: text-to-image and reference-image editing (`/v1/images/generations`, `/v1/images/edits`). The result
  is stored as a durable DSH attachment and rendered inline.
- `muse_generate_video`: text-to-video and first-frame image-to-video (`/v1/videos` plus polling). The chat card plays the clip
  with a native `<video controls>` player.
- `muse_configure`: persists `baseUrl` / `apiKey` through the profile config editor and verifies the connection with
  `/healthz` and `/v1/models`.
- Reference images accepted as an absolute path (`reference_image_path`, `first_frame_path`) or as a data URL / http(s) URL
  (`reference_image_url`, `first_frame_url`), so an image attached to the conversation can be edited or animated directly.
- Browser cards for both tools: image card with a fallback to the service URL, video card with a link fallback when inline
  playback is refused.
- Failure cards: a settled call that failed persists no `presentationMeta`, so the card falls back to the recorded result
  text and shows the service's own error message instead of an endless spinner.
- Environment-variable fallback (`MUSE2API_BASE_URL`, `MUSE2API_KEY`, `MUSE2API_IMAGE_MODEL`, `MUSE2API_VIDEO_MODEL`).
- Manifest invariant tests (`node --test`) and a CI workflow.

### Security

- The origin is pinned to `http(s)`: a `baseUrl` that is not an absolute http(s) URL falls back to the default, so a `file:`
  value cannot turn every request into a local read.
- Reference URLs must be absolute `http(s)`; base64 data URLs must be `image/png|jpeg|webp|gif`. Anything else is rejected
  before a network call, so a `javascript:` or `file:` value does not reach `fetch`.
- Local references must be absolute paths carrying one of those four extensions, must be a regular file, and are size-checked
  with `stat` before being read.
- Reference images and gateway payloads are capped at 16 MiB, including inline `b64_json` and bytes fetched from a media URL;
  `content-length` is honoured when present.
- Media URLs returned by a gateway and card links are scheme-checked before they reach `fetch`, `<img src>`, `<video src>` or
  `<a href>`.

### Notes

- Dependency-free: React comes from the DSH browser module table; the Host half only uses global `fetch` and Node built-ins.
- Tested against DeepSeek Harness `0.2.2-rc.5` and muse2api `1.6.12` (image 40–55 s, a 12 s clip ≈ 200 s wall clock).
