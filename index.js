/**
 * Muse2api media tools for DeepSeek Harness.
 *
 * Registers three model-facing tools that talk to a local muse2api service:
 *
 * - `muse_generate_image` calls `/v1/images/generations` (or `/v1/images/edits`
 *   with a reference picture), commits the bytes into the durable attachment
 *   store, and returns an image block so the picture shows inline and an
 *   image-capable model can see it in later turns.
 * - `muse_generate_video` submits `/v1/videos`, polls `/v1/videos/{id}` to
 *   completion, and returns the media URL the paired client card plays.
 * - `muse_configure` persists the service URL and API key through the profile's
 *   config editor and probes `/healthz`.
 *
 * Why not `defineTool`: `@deepseek-ai/dsh-tools` is not resolvable from a
 * profile-installed plugin, so this module registers the raw JSON Schema
 * definitions the registry accepts — the same shape an MCP server registers.
 *
 * @module dsh-plugin-muse2api-media
 */

export const name = 'muse2api-media'
export const inject = ['tools']

/** Defaults used when the row config leaves a field empty. */
const DEFAULTS = {
  baseUrl: 'http://127.0.0.1:18610',
  apiKey: '',
  imageModel: 'muse-image',
  videoModel: 'muse-video',
  imageTimeoutMs: 300000,
  videoTimeoutMs: 900000,
}

/** Media types `dsh-attachment` accepts for a durable image. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/**
 * Reference-image ceiling, in bytes. A model can be talked into passing any
 * path or URL it likes, so both directions are bounded: reading a 4 GiB file
 * into a base64 string, or letting a gateway hand back an unbounded payload,
 * is a memory event this plugin does not need to enable.
 */
const MAX_REFERENCE_BYTES = 16 * 1024 * 1024

/** Extension -> media type for a local reference image. Nothing else is read. */
const REFERENCE_EXTENSIONS = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
])

/** The only data URL shape a reference image may use. */
const REFERENCE_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i

/**
 * Reject anything that is not an absolute http(s) URL.
 *
 * `fetch` accepts `file:`, and a browser accepts `javascript:` in an `href`;
 * a gateway answer or a model-supplied argument must not reach either.
 * @param {unknown} value - candidate value from a tool argument or a response.
 * @param {string} field - field name used in the error message.
 * @returns {string} the normalized URL.
 */
function httpUrl(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a non-empty http(s) URL`)
  }
  let parsed
  try {
    parsed = new URL(value.trim())
  } catch {
    throw new Error(`${field} must be an absolute http(s) URL, got: ${String(value).slice(0, 120)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${field} must use http or https, got ${parsed.protocol}`)
  }
  return parsed.toString()
}

/**
 * Normalize a reference image: a base64 image data URL or an http(s) URL.
 * @param {unknown} value - caller-supplied reference.
 * @param {string} field - field name used in the error message.
 * @returns {string} a value safe to forward to the gateway.
 */
function referenceImage(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a non-empty image reference`)
  }
  const trimmed = value.trim()
  if (trimmed.toLowerCase().startsWith('data:')) {
    if (!REFERENCE_DATA_URL.test(trimmed)) {
      throw new Error(`${field} must be a base64 data URL of a png, jpeg, webp or gif image`)
    }
    // base64 inflates by 4/3; stripping whitespace keeps the estimate honest.
    const payload = trimmed.length - trimmed.indexOf(',') - 1
    if (payload * 3 / 4 > MAX_REFERENCE_BYTES) {
      throw new Error(`${field} is larger than ${Math.round(MAX_REFERENCE_BYTES / 1024 / 1024)} MiB`)
    }
    return trimmed
  }
  return httpUrl(trimmed, field)
}

/**
 * Normalize the row config, falling back to environment variables and defaults.
 * @param {Record<string, unknown>} raw - the row's config object from the patch.
 * @returns {{baseUrl: string, apiKey: string, imageModel: string, videoModel: string, imageTimeoutMs: number, videoTimeoutMs: number}}
 */
function resolveConfig(raw) {
  const config = raw && typeof raw === 'object' ? raw : {}
  const pick = (key, envKey) => {
    const value = config[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
    const env = process.env[envKey]
    return typeof env === 'string' && env.trim() !== '' ? env.trim() : ''
  }
  const rawBase = (pick('baseUrl', 'MUSE2API_BASE_URL') || DEFAULTS.baseUrl).replace(/\/+$/, '')
  // The one origin the plugin contacts is pinned to http(s): a `file:` baseUrl
  // would turn every request into a local read.
  const baseUrl = /^https?:\/\/[^\s]+$/i.test(rawBase) ? rawBase : DEFAULTS.baseUrl
  const number = (key, fallback) => {
    const value = Number(config[key])
    return Number.isFinite(value) && value > 0 ? value : fallback
  }
  return {
    baseUrl,
    apiKey: pick('apiKey', 'MUSE2API_KEY'),
    imageModel: pick('imageModel', 'MUSE2API_IMAGE_MODEL') || DEFAULTS.imageModel,
    videoModel: pick('videoModel', 'MUSE2API_VIDEO_MODEL') || DEFAULTS.videoModel,
    imageTimeoutMs: number('imageTimeoutMs', DEFAULTS.imageTimeoutMs),
    videoTimeoutMs: number('videoTimeoutMs', DEFAULTS.videoTimeoutMs),
  }
}

/**
 * Call the muse2api service and turn a non-2xx answer into a readable error.
 * @param {string} url - absolute request URL.
 * @param {object} options - fetch options; the caller encodes the body.
 * @param {string} apiKey - bearer token, may be empty.
 * @param {AbortSignal} [signal] - caller cancellation.
 * @returns {Promise<any>} the parsed JSON body.
 */
async function requestJson(url, options, apiKey, signal) {
  const headers = { ...(options.headers || {}) }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  let response
  try {
    response = await fetch(url, { ...options, headers, signal })
  } catch (error) {
    if (signal && signal.aborted) throw error
    throw new Error(`muse2api is not reachable at ${url}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!response.ok) {
    const detail = body && typeof body === 'object'
      ? (typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail ?? body))
      : text.slice(0, 300)
    throw new Error(`muse2api ${response.status} ${response.statusText}: ${detail || 'empty response'}`)
  }
  return body
}

/**
 * Sniff the media type of generated bytes.
 * @param {Uint8Array} data - file bytes.
 * @returns {string | undefined} one of the accepted image media types.
 */
function sniffImageType(data) {
  const at = (offset, bytes) => bytes.every((value, index) => data[offset + index] === value)
  if (at(0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (at(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif'
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp'
  return undefined
}

/**
 * Read a local reference image into a data URL the service accepts.
 *
 * Only the four image extensions are read, and the size is checked before the
 * read so a mistaken (or prompt-injected) path cannot pull a large file into
 * memory or push it to the gateway.
 * @param {string} filePath - absolute path of the reference picture.
 * @param {string} field - argument name used in the error messages.
 * @returns {Promise<string>} `data:<mime>;base64,<payload>`.
 */
async function fileToDataUrl(filePath, field = 'reference_image_path') {
  const { readFile, stat } = await import('node:fs/promises')
  const { extname, isAbsolute } = await import('node:path')
  if (!isAbsolute(filePath)) {
    throw new Error(`${field} must be an absolute path, got: ${filePath.slice(0, 120)}`)
  }
  const extension = extname(filePath).toLowerCase()
  const mime = REFERENCE_EXTENSIONS.get(extension)
  if (!mime) {
    throw new Error(`${field} must end in ${[...REFERENCE_EXTENSIONS.keys()].join(', ')}`)
  }
  const info = await stat(filePath)
  if (!info.isFile()) throw new Error(`${field} must point at a regular file`)
  if (info.size > MAX_REFERENCE_BYTES) {
    throw new Error(`${field} is larger than ${Math.round(MAX_REFERENCE_BYTES / 1024 / 1024)} MiB`)
  }
  const bytes = await readFile(filePath)
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

/**
 * Whether the calling model route declares image input. Mirrors the strict gate
 * `read_image` uses, so an image block never enters a request that would reject it.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {any} exec - the tool execution context.
 * @returns {Promise<boolean>} true when the route accepts images.
 */
async function routeAcceptsImages(ctx, exec) {
  try {
    const routed = exec?.agent?.session?.requestHeader?.()?.config
    const provider = routed?.provider ?? exec?.agent?.options?.provider
    const model = routed?.model ?? exec?.agent?.options?.model
    const llm = ctx.get('llm')
    if (!provider || !model || !llm) return false
    const info = await llm.resolveModelInfo(provider, model, exec.signal)
    return Array.isArray(info?.inputModalities) && info.inputModalities.includes('image')
  } catch {
    return false
  }
}

/**
 * Sleep that settles early when the caller cancels.
 * @param {number} ms - delay in milliseconds.
 * @param {AbortSignal} signal - caller cancellation.
 * @returns {Promise<void>} resolves after the delay or on abort.
 */
function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

/** A text-only render for tools whose value carries no picture. */
function textRender(_args, value) {
  return [{ type: 'text', text: String(value?.text ?? JSON.stringify(value ?? null)) }]
}

/**
 * Register the Muse tools on the tool registry.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context with `tools`.
 * @param {Record<string, unknown>} config - the row's configuration.
 * @returns {void}
 */
export function apply(ctx, config) {
  let live = resolveConfig(config)

  ctx.tools.register({
    name: 'muse_generate_image',
    description: 'Generate or edit a picture through the local muse2api service (Muse Image, web quota). '
      + 'Returns the picture inline together with its media URL. '
      + 'Pass `reference_image_path` to edit an existing picture instead of generating a new one. '
      + 'One call usually takes 30-240 seconds; wait for it instead of calling again.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt'],
      properties: {
        prompt: {
          type: 'string',
          description: 'What the picture should show. Write a complete visual description.',
        },
        size: {
          type: 'string',
          description: 'Aspect ratio or size, for example 1:1, 16:9, 9:16, 1024x1536. Omit to let Muse choose.',
        },
        reference_image_path: {
          type: 'string',
          description: 'Absolute path of an existing image to edit; omit for text-to-image.',
        },
        reference_image_url: {
          type: 'string',
          description: 'Data URL or http(s) URL of an existing image to edit. Use it when the picture was attached to the conversation instead of saved on disk.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['url', 'prompt', 'model', 'bytes', 'width', 'height', 'showImage', 'text'],
        properties: {
          text: { type: 'string', description: 'Model-facing result envelope.' },
          url: { type: 'string' },
          prompt: { type: 'string' },
          model: { type: 'string' },
          bytes: { type: 'integer' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          showImage: { type: 'boolean' },
          image: {
            type: 'object',
            additionalProperties: false,
            required: ['attachmentId', 'mediaType', 'bytes', 'width', 'height'],
            properties: {
              attachmentId: { type: 'string' },
              mediaType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
              bytes: { type: 'integer' },
              width: { type: 'integer' },
              height: { type: 'integer' },
              name: { type: 'string' },
            },
          },
        },
      },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: String(value.text ?? '') }]
        if (value.showImage && value.image) blocks.push({ type: 'image', attachment: value.image })
        return blocks
      },
      presentationMeta: (_args, value) => ({
        url: value.url,
        prompt: value.prompt,
        model: value.model,
        bytes: value.bytes,
        width: value.width,
        height: value.height,
        image: value.image,
      }),
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const prompt = String(args.prompt || '').trim()
      if (!prompt) throw new Error('prompt must not be empty')
      // `response_format: url` keeps the media address in the payload (b64_json drops it),
      // so the card always has a link and the attachment is fetched from that address.
      const payload = { model: live.imageModel, prompt, response_format: 'url' }
      if (args.size) payload.size = String(args.size).trim()
      let path = '/v1/images/generations'
      if (args.reference_image_url) {
        payload.image = referenceImage(args.reference_image_url, 'reference_image_url')
        path = '/v1/images/edits'
      } else if (args.reference_image_path) {
        payload.image = await fileToDataUrl(String(args.reference_image_path).trim(), 'reference_image_path')
        path = '/v1/images/edits'
      }
      const timeout = live.imageTimeoutMs
      const controller = new AbortController()
      const onAbort = () => controller.abort()
      exec.signal?.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => controller.abort(), timeout)
      let body
      try {
        body = await requestJson(`${live.baseUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }, live.apiKey, controller.signal)
      } catch (error) {
        if (controller.signal.aborted && !exec.signal?.aborted) {
          throw new Error(`muse2api image generation timed out after ${Math.round(timeout / 1000)}s`)
        }
        throw error
      } finally {
        clearTimeout(timer)
        exec.signal?.removeEventListener('abort', onAbort)
      }
      const item = Array.isArray(body?.data) ? body.data[0] : undefined
      if (!item) throw new Error('muse2api returned no image data')
      const rawUrl = typeof item.url === 'string' ? item.url : ''
      const inlineBase64 = typeof item.b64_json === 'string' ? item.b64_json : ''
      if (!rawUrl && !inlineBase64) throw new Error('muse2api returned no media URL and no image bytes')
      const absoluteUrl = rawUrl
        ? httpUrl(rawUrl.startsWith('http') ? rawUrl : `${live.baseUrl}${rawUrl}`, 'muse2api image url')
        : ''
      const budget = `${Math.round(MAX_REFERENCE_BYTES / 1024 / 1024)} MiB`
      let data
      if (inlineBase64) {
        if (inlineBase64.length * 3 / 4 > MAX_REFERENCE_BYTES) {
          throw new Error(`muse2api returned more than ${budget} of inline image data`)
        }
        data = new Uint8Array(Buffer.from(inlineBase64, 'base64'))
      } else {
        // The service serves the media itself; pull the bytes so the picture becomes a
        // durable attachment that survives a restart and can be shown to the model.
        const mediaResponse = await fetch(absoluteUrl, {
          headers: live.apiKey ? { Authorization: `Bearer ${live.apiKey}` } : {},
          signal: controller.signal,
        })
        if (!mediaResponse.ok) {
          throw new Error(`muse2api media fetch failed: HTTP ${mediaResponse.status}`)
        }
        const declared = Number(mediaResponse.headers?.get?.('content-length'))
        if (Number.isFinite(declared) && declared > MAX_REFERENCE_BYTES) {
          throw new Error(`muse2api served an image larger than ${budget}`)
        }
        data = new Uint8Array(await mediaResponse.arrayBuffer())
        if (data.byteLength > MAX_REFERENCE_BYTES) {
          throw new Error(`muse2api served an image larger than ${budget}`)
        }
      }
      const mediaType = sniffImageType(data) ?? 'image/png'
      const attachments = ctx.get('attachments')
      let image
      if (attachments && IMAGE_TYPES.has(mediaType)) {
        try {
          const name = absoluteUrl.split('/').pop() || 'muse-image.png'
          const ref = await attachments.saveImage({ data, mediaType, name })
          image = {
            attachmentId: String(ref.attachmentId),
            mediaType: ref.mediaType,
            bytes: Number(ref.bytes) || data.byteLength,
            width: Number(ref.width) || 0,
            height: Number(ref.height) || 0,
            ...(ref.name === undefined ? {} : { name: ref.name }),
          }
        } catch {
          image = undefined
        }
      }
      const showImage = image !== undefined && await routeAcceptsImages(ctx, exec)
      const text = `Generated image ${image ? `${image.width}x${image.height}` : ''} via ${live.imageModel}: ${absoluteUrl}`
        + (showImage ? '' : '\nThe current model route does not accept image input, so the picture is shown in the chat card only.')
      return {
        text,
        url: absoluteUrl,
        prompt,
        model: live.imageModel,
        bytes: image ? image.bytes : data.byteLength,
        width: image ? image.width : 0,
        height: image ? image.height : 0,
        showImage,
        ...(image === undefined ? {} : { image }),
      }
    },
  })

  ctx.tools.register({
    name: 'muse_generate_video',
    description: 'Generate a short video through the local muse2api service (Muse Video, web quota). '
      + 'Submits the asynchronous task, polls it to completion and returns the media URL that the chat card plays inline. '
      + 'A clip normally takes 1-6 minutes; keep the call running instead of submitting it again.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['prompt'],
      properties: {
        prompt: {
          type: 'string',
          description: 'What happens in the video, including camera movement and style.',
        },
        duration: {
          type: 'integer',
          description: 'Requested clip length in seconds, usually 5, 6, 8 or 10.',
        },
        aspect_ratio: {
          type: 'string',
          description: '9:16 for portrait, 16:9 for landscape.',
        },
        first_frame_path: {
          type: 'string',
          description: 'Absolute path of an image used as the first frame; omit for text-to-video.',
        },
        first_frame_url: {
          type: 'string',
          description: 'Data URL or http(s) URL of the first-frame image. Use it when the picture was attached to the conversation instead of saved on disk.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'taskId', 'url', 'prompt', 'model', 'bytes', 'elapsed'],
        properties: {
          text: { type: 'string', description: 'Model-facing result envelope.' },
          taskId: { type: 'string' },
          url: { type: 'string' },
          prompt: { type: 'string' },
          model: { type: 'string' },
          bytes: { type: 'integer' },
          elapsed: { type: 'number' },
        },
      },
      render: textRender,
      presentationMeta: (_args, value) => ({
        url: value.url, prompt: value.prompt, model: value.model,
        bytes: value.bytes, elapsed: value.elapsed, taskId: value.taskId,
      }),
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const prompt = String(args.prompt || '').trim()
      if (!prompt) throw new Error('prompt must not be empty')
      const payload = { model: live.videoModel, prompt }
      if (args.duration !== undefined && args.duration !== null) payload.duration = Number(args.duration)
      if (args.aspect_ratio) payload.aspect_ratio = String(args.aspect_ratio).trim()
      if (args.first_frame_url) payload.image = referenceImage(args.first_frame_url, 'first_frame_url')
      else if (args.first_frame_path) payload.image = await fileToDataUrl(String(args.first_frame_path).trim(), 'first_frame_path')
      const started = Date.now()
      const created = await requestJson(`${live.baseUrl}/v1/videos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, live.apiKey, exec.signal)
      const taskId = created?.id || created?.task_id
      if (!taskId) throw new Error('muse2api returned no video task id')
      const deadline = started + live.videoTimeoutMs
      let status = String(created?.status || 'queued')
      let task = created
      while (status !== 'completed' && status !== 'failed') {
        if (exec.signal?.aborted) throw new Error('video generation cancelled')
        if (Date.now() > deadline) {
          throw new Error(`video task ${taskId} is still ${status} after ${Math.round(live.videoTimeoutMs / 1000)}s; `
            + `poll ${live.baseUrl}/v1/videos/${taskId} later`)
        }
        await delay(4000, exec.signal)
        task = await requestJson(`${live.baseUrl}/v1/videos/${encodeURIComponent(taskId)}`, { method: 'GET' }, live.apiKey, exec.signal)
        status = String(task?.status || status)
      }
      if (status === 'failed') throw new Error(`muse2api video task failed: ${task?.error || 'unknown error'}`)
      const rawUrl = task?.url || task?.result?.url || task?.video?.url
      if (!rawUrl) throw new Error('muse2api video task finished without a media URL')
      const url = httpUrl(String(rawUrl).startsWith('http') ? String(rawUrl) : `${live.baseUrl}${rawUrl}`,
        'muse2api video url')
      const bytes = Number(task?.result?.bytes) || 0
      const elapsed = (Date.now() - started) / 1000
      return {
        text: `Generated video (${Math.round(bytes / 1024 / 1024 * 10) / 10} MB, ${Math.round(elapsed)}s) via ${live.videoModel}: ${url}`,
        taskId: String(taskId),
        url,
        prompt,
        model: live.videoModel,
        bytes,
        elapsed,
      }
    },
  })

  ctx.tools.register({
    name: 'muse_configure',
    description: 'Save the muse2api service URL and API key used by the Muse image and video tools, then verify the connection. '
      + 'Call it when the user gives a new address or key, or when a generation call reports that the service is unreachable.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        base_url: {
          type: 'string',
          description: 'Service origin such as http://127.0.0.1:18610. Omit to keep the current value.',
        },
        api_key: {
          type: 'string',
          description: 'The m2a_... API key printed by muse2api. Omit to keep the current value.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'baseUrl', 'hasApiKey', 'reachable', 'detail'],
        properties: {
          text: { type: 'string', description: 'Model-facing result envelope.' },
          baseUrl: { type: 'string' },
          hasApiKey: { type: 'boolean' },
          reachable: { type: 'boolean' },
          detail: { type: 'string' },
        },
      },
      render: textRender,
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const next = {}
      if (typeof args.base_url === 'string' && args.base_url.trim()) {
        next.baseUrl = args.base_url.trim().replace(/\/+$/, '')
      }
      if (typeof args.api_key === 'string' && args.api_key.trim()) {
        next.apiKey = args.api_key.trim()
      }
      if (Object.keys(next).length > 0) {
        const entry = ctx.fiber?.entry
        const editor = ctx.get('configEditor')
        if (!entry || !editor) {
          throw new Error('this profile cannot persist plugin configuration; edit the row config manually')
        }
        await editor.edit(entry, (current) => ({ ...(current || {}), ...next }))
        live = resolveConfig({ ...(entry.options?.config || {}), ...next })
      }
      let reachable = false
      let detail = ''
      try {
        const response = await fetch(`${live.baseUrl}/healthz`, { signal: AbortSignal.timeout(5000) })
        reachable = response.ok
        detail = `HTTP ${response.status}`
      } catch (error) {
        detail = error instanceof Error ? error.message : String(error)
      }
      // `/healthz` says nothing about the key, so ask an authenticated endpoint too.
      let keyState = live.apiKey ? 'unverified' : 'missing'
      if (reachable && live.apiKey) {
        try {
          const auth = await fetch(`${live.baseUrl}/v1/models`, {
            headers: { Authorization: `Bearer ${live.apiKey}` },
            signal: AbortSignal.timeout(8000),
          })
          keyState = auth.ok ? 'valid' : auth.status === 401 ? 'rejected (HTTP 401)' : `HTTP ${auth.status}`
        } catch (error) {
          keyState = error instanceof Error ? error.message : String(error)
        }
      }
      return {
        text: `muse2api at ${live.baseUrl}: ${reachable ? 'reachable' : 'not reachable'} (${detail}). `
          + `API key ${keyState}.`,
        baseUrl: live.baseUrl,
        hasApiKey: live.apiKey !== '',
        reachable,
        detail: `${detail}; key ${keyState}`,
      }
    },
  })
}
