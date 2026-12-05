/**
 * Chat cards for the Muse2api media tools.
 *
 * Registers two `tool.call.toolview` entries:
 * - `muse_generate_image` renders the generated picture inline. It loads the
 *   durable attachment through the Gateway-authorized `loadImage` loader and
 *   falls back to the service media URL.
 * - `muse_generate_video` renders a native player for the clip the service
 *   keeps under `/v1/media/...`, with a plain link when the player is refused.
 *
 * @module dsh-plugin-muse2api-media/client
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-muse2api-media',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** @returns {(zh: string, en: string) => string} a picker for the active UI language. */
    function picker() {
      const english = typeof document !== 'undefined'
        && (document.documentElement.lang || '').toLowerCase().startsWith('en')
      return (zh, en) => (english ? en : zh)
    }

    /** Shared card shell: rounded surface, hairline border, muted caption. */
    const shell = {
      marginTop: 6,
      padding: 10,
      borderRadius: 10,
      border: '1px solid rgba(127,127,127,0.28)',
      background: 'rgba(127,127,127,0.06)',
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
      maxWidth: 520,
    }
    const caption = { fontSize: 12, opacity: 0.72, lineHeight: 1.5, overflowWrap: 'anywhere' }
    const link = { color: 'inherit', textDecoration: 'underline', opacity: 0.85 }
    const body = {
      margin: 0,
      fontSize: 12,
      lineHeight: 1.5,
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
      maxHeight: 260,
      overflow: 'auto',
      fontFamily: 'inherit',
    }
    const heading = { ...caption, fontWeight: 600, opacity: 0.9 }

    /**
     * A URL the card is willing to put in `src` or `href`: http(s), or a
     * same-origin absolute path. A gateway answer is untrusted input, and a
     * `javascript:` value in an `href` is one refactor away from script
     * execution, so anything else renders as “no URL” instead.
     * @param {unknown} value - `meta.url` of a settled call.
     * @returns {string} the usable URL, or an empty string.
     */
    function safeUrl(value) {
      if (typeof value !== 'string') return ''
      const trimmed = value.trim()
      if (trimmed.startsWith('/')) return trimmed
      return /^https?:\/\//i.test(trimmed) ? trimmed : ''
    }

    /** Read the persisted presentation metadata of a settled call. */
    function readMeta(props) {
      if (props.phase !== 'result' || !props.block) return null
      const meta = props.block.meta
      return meta && typeof meta === 'object' ? meta : null
    }

    /**
     * Flatten a settled result's content blocks into display text.
     *
     * A failed call persists no `presentationMeta` (the pipeline drops it), so
     * the card must fall back to the result text. Without this the row showed
     * 「正在生成视频…」 forever and the failure was invisible.
     */
    function resultTextOf(block) {
      if (!block || !Array.isArray(block.content)) return ''
      const parts = []
      for (const part of block.content) {
        if (part && part.type === 'text' && typeof part.text === 'string') parts.push(part.text)
        else if (part) parts.push(JSON.stringify(part, null, 2))
      }
      return parts.join('\n')
    }

    /** Header + optional body for a call that has no usable metadata. */
    function fallbackCard(props, t, titles) {
      const settled = props.phase === 'result'
      const failed = settled && !!props.block && !!props.block.isError
      const title = failed ? titles.failed : settled ? titles.settled : titles.pending
      const detail = settled ? resultTextOf(props.block) : ''
      return h('div', { style: shell },
        h('div', { style: heading }, title),
        detail
          ? h('pre', { style: { ...body, color: failed ? '#e06c75' : 'inherit' } }, detail)
          : null)
    }

    /** Inline picture with a loading and a failure state. */
    function MuseImageCard(props) {
      const t = picker()
      const meta = readMeta(props)
      const [src, setSrc] = React.useState(null)
      const [broken, setBroken] = React.useState(false)
      const attachmentId = meta && meta.image && meta.image.attachmentId
      const remoteUrl = safeUrl(meta && meta.url)
      const loadImage = props.loadImage

      React.useEffect(() => {
        let alive = true
        setSrc(null)
        setBroken(false)
        if (!meta) return () => { alive = false }
        const run = async () => {
          if (meta.image && typeof loadImage === 'function') {
            try {
              const url = await loadImage(meta.image)
              if (alive && url) { setSrc(url); return }
            } catch {
              /* fall through to the service URL */
            }
          }
          if (alive && remoteUrl) setSrc(remoteUrl)
        }
        run()
        return () => { alive = false }
      }, [attachmentId, remoteUrl])

      if (!meta) {
        return fallbackCard(props, t, {
          pending: t('正在生成图片…', 'Generating image…'),
          settled: t('Muse 图片', 'Image from Muse'),
          failed: t('图片生成失败', 'Image generation failed'),
        })
      }

      const size = meta.width && meta.height ? `${meta.width}×${meta.height}` : ''
      const kilobytes = meta.bytes ? `${Math.round(meta.bytes / 1024)} KB` : ''

      return h('div', { style: shell },
        h('div', { style: { ...caption, fontWeight: 600, opacity: 0.9 } },
          t('Muse 生成的图片', 'Image from Muse'),
          size ? h('span', { style: { opacity: 0.65, fontWeight: 400 } }, ` · ${size}`) : null),
        src
          ? h('img', {
            src,
            alt: meta.prompt || t('Muse 生成的图片', 'Image from Muse'),
            onError: () => setBroken(true),
            style: {
              display: broken ? 'none' : 'block',
              maxWidth: '100%',
              maxHeight: 420,
              borderRadius: 8,
              background: 'rgba(127,127,127,0.12)',
            },
          })
          : h('div', { style: { ...caption } }, t('图片加载中…', 'Loading image…')),
        broken
          ? h('div', { style: caption },
            t('图片预览失败，', 'Preview unavailable, '),
            remoteUrl ? h('a', { href: remoteUrl, target: '_blank', rel: 'noreferrer', style: link }, remoteUrl) : null)
          : null,
        meta.prompt ? h('div', { style: caption }, meta.prompt) : null,
        h('div', { style: { ...caption, display: 'flex', gap: 10, flexWrap: 'wrap' } },
          remoteUrl
            ? h('a', { href: remoteUrl, target: '_blank', rel: 'noreferrer', style: link },
              t('打开原图', 'Open original'))
            : null,
          kilobytes ? h('span', null, kilobytes) : null,
          meta.model ? h('span', null, meta.model) : null),
      )
    }

    /** Native player for a generated clip, with a link fallback. */
    function MuseVideoCard(props) {
      const t = picker()
      const meta = readMeta(props)
      const [broken, setBroken] = React.useState(false)
      const url = safeUrl(meta && meta.url)

      if (!meta) {
        return fallbackCard(props, t, {
          pending: t('正在生成视频…', 'Generating video…'),
          settled: t('Muse 视频', 'Video from Muse'),
          failed: t('视频生成失败', 'Video generation failed'),
        })
      }

      const megabytes = meta.bytes ? `${Math.round(meta.bytes / 1024 / 1024 * 10) / 10} MB` : ''
      const seconds = meta.elapsed ? `${Math.round(meta.elapsed)}s` : ''

      return h('div', { style: shell },
        h('div', { style: { ...caption, fontWeight: 600, opacity: 0.9 } },
          t('Muse 生成的视频', 'Video from Muse'),
          seconds ? h('span', { style: { opacity: 0.65, fontWeight: 400 } }, ` · ${seconds}`) : null),
        url && !broken
          ? h('video', {
            src: url,
            controls: true,
            preload: 'metadata',
            playsInline: true,
            onError: () => setBroken(true),
            style: {
              display: 'block',
              maxWidth: '100%',
              maxHeight: 420,
              borderRadius: 8,
              background: '#000',
            },
          })
          : h('div', { style: caption }, t('这个位置不能直接播放，请用下面的链接打开。', 'Inline playback is unavailable here; open the link below.')),
        meta.prompt ? h('div', { style: caption }, meta.prompt) : null,
        h('div', { style: { ...caption, display: 'flex', gap: 10, flexWrap: 'wrap' } },
          url ? h('a', { href: url, target: '_blank', rel: 'noreferrer', style: link }, t('打开视频', 'Open video')) : null,
          megabytes ? h('span', null, megabytes) : null,
          meta.model ? h('span', null, meta.model) : null),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('tool.call.toolview', () => {
          const disposers = [
            ctx.slots.register({ name: 'tool.call.toolview', key: 'muse_generate_image' }, MuseImageCard),
            ctx.slots.register({ name: 'tool.call.toolview', key: 'muse_generate_video' }, MuseVideoCard),
          ].filter((dispose) => typeof dispose === 'function')
          return () => {
            for (const dispose of disposers) {
              try { dispose() } catch { /* the slot may already be gone */ }
            }
          }
        })
      },
    }
  },
})
