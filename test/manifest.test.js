import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const read = (name) => readFile(path.join(root, name), 'utf8')

const pkg = JSON.parse(await read('package.json'))
const clientSource = await read('client.js')
const patchSource = await read('cordis.patch.yml')

/** Expand the simple `<dir>/*<ext>` entries the `files` field uses. */
async function expand(entry) {
  if (!entry.includes('*')) return [entry]
  const slash = entry.lastIndexOf('/')
  const dir = slash === -1 ? '.' : entry.slice(0, slash)
  const glob = entry.slice(slash + 1)
  const suffix = glob.replace(/^\*/, '')
  const names = await readdir(path.join(root, dir))
  return names.filter((name) => name.endsWith(suffix)).map((name) => path.join(dir, name))
}

test('the package name is the single identity every half agrees on', () => {
  assert.match(clientSource, new RegExp(`id:\\s*'${pkg.name.replace('/', '\\/')}'`),
    'client.js must register under the package name')
  assert.match(patchSource, new RegExp(`name:\\s*'${pkg.name.replace('/', '\\/')}'`),
    'cordis.patch.yml must insert the row under the package name')
})

test('package metadata is publishable', () => {
  assert.equal(pkg.private, undefined, 'a published package must not be private')
  assert.equal(pkg.license, 'MIT')
  assert.equal(typeof pkg.repository?.url, 'string')
  assert.equal(typeof pkg.description, 'string')
  assert.ok(pkg.keywords.length >= 5)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.deepEqual(pkg.dsh?.client?.inject, ['@deepseek-ai/dsh-client-ui-tool'])
})

test('every exported entry point exists on disk', async () => {
  for (const target of Object.values(pkg.exports)) {
    if (target.includes('*')) {
      const expanded = await expand(target.replace('./', ''))
      assert.ok(expanded.length > 0, `${target} matched nothing`)
      continue
    }
    assert.ok(existsSync(path.join(root, target)), `${target} is missing`)
  }
})

test('every published path exists', async () => {
  for (const entry of pkg.files) {
    if (entry.includes('*')) {
      assert.ok((await expand(entry)).length > 0, `${entry} matched nothing`)
      continue
    }
    assert.ok(existsSync(path.join(root, entry)), `${entry} is missing`)
  }
  assert.ok(existsSync(path.join(root, 'LICENSE')), 'LICENSE is missing')
  assert.ok(existsSync(path.join(root, 'README.md')), 'README.md is missing')
})

test('the locale detail documents exist', async () => {
  for (const name of ['zh.json', 'en.json']) {
    const locale = JSON.parse(await read(path.join('locale', name)))
    const detail = locale.meta.detail
    assert.ok(existsSync(path.join(root, detail)), `${name} points at a missing ${detail}`)
    assert.equal(typeof locale.meta.title, 'string')
    assert.equal(typeof locale.meta.description, 'string')
  }
})

/** Register the plugin against a fake Cordis context and return the definitions. */
async function registered(config = {}) {
  const { apply } = await import('../index.js')
  const defs = []
  const ctx = {
    tools: { register: (definition) => defs.push(definition) },
    get: () => undefined,
  }
  apply(ctx, config)
  return defs
}

test('apply() registers the three documented tools', async () => {
  const defs = await registered()
  assert.deepEqual(defs.map((d) => d.name).sort(), [
    'muse_configure',
    'muse_generate_image',
    'muse_generate_video',
  ])
  for (const def of defs) {
    assert.equal(def.parameters.type, 'object', `${def.name} parameters must be an object schema`)
    assert.equal(def.parameters.additionalProperties, false)
    for (const key of def.parameters.required ?? []) {
      assert.ok(key in def.parameters.properties, `${def.name}.${key} is required but undeclared`)
    }
    assert.equal(typeof def.execute, 'function')
    assert.equal(typeof def.output?.render, 'function')
  }
})

test('video and image tools accept a reference image two ways', async () => {
  const defs = await registered()
  const image = defs.find((d) => d.name === 'muse_generate_image')
  const video = defs.find((d) => d.name === 'muse_generate_video')
  for (const key of ['reference_image_path', 'reference_image_url']) {
    assert.ok(key in image.parameters.properties, `muse_generate_image must accept ${key}`)
  }
  for (const key of ['first_frame_path', 'first_frame_url', 'duration', 'aspect_ratio']) {
    assert.ok(key in video.parameters.properties, `muse_generate_video must accept ${key}`)
  }
})

test('an empty prompt fails before any network call', async () => {
  const defs = await registered()
  for (const name of ['muse_generate_image', 'muse_generate_video']) {
    const def = defs.find((d) => d.name === name)
    await assert.rejects(() => def.execute({ prompt: '   ' }, {}), /prompt must not be empty/)
  }
})

test('muse_configure trims the base URL and reports reachability', async () => {
  const defs = await registered({ baseUrl: 'http://127.0.0.1:18610///', apiKey: 'k' })
  const def = defs.find((d) => d.name === 'muse_configure')
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200 })
  try {
    const result = await def.execute({}, {})
    assert.equal(result.baseUrl, 'http://127.0.0.1:18610')
    assert.equal(result.reachable, true)
    assert.equal(result.hasApiKey, true)
    assert.match(result.text, /reachable/)
  } finally {
    globalThis.fetch = original
  }
})

test('row config wins over the environment fallback', async () => {
  const env = process.env.MUSE2API_BASE_URL
  process.env.MUSE2API_BASE_URL = 'http://env-host:1234'
  const original = globalThis.fetch
  globalThis.fetch = async (url) => ({ ok: String(url).startsWith('http://row-host'), status: 200 })
  try {
    const fromEnv = (await registered({})).find((d) => d.name === 'muse_configure')
    assert.equal((await fromEnv.execute({}, {})).baseUrl, 'http://env-host:1234')
    const fromRow = (await registered({ baseUrl: 'http://row-host:9' })).find((d) => d.name === 'muse_configure')
    assert.equal((await fromRow.execute({}, {})).baseUrl, 'http://row-host:9')
  } finally {
    globalThis.fetch = original
    if (env === undefined) delete process.env.MUSE2API_BASE_URL
    else process.env.MUSE2API_BASE_URL = env
  }
})

test('the browser half registers both tool views and never injects HTML', () => {
  assert.match(clientSource, /'muse_generate_image'/)
  assert.match(clientSource, /'muse_generate_video'/)
  assert.equal(clientSource.includes('dangerouslySetInnerHTML'), false)
  assert.equal(clientSource.includes('innerHTML'), false)
  assert.match(clientSource, /window\.__ModuleLoader__\.load\(/)
})

test('the card refuses anything but http(s) or a same-origin path', () => {
  assert.match(clientSource, /function safeUrl\(/)
  assert.match(clientSource, /return \/\^https\?:\\\/\\\/\/i\.test\(trimmed\) \? trimmed : ''/)
  const uses = clientSource.match(/safeUrl\(meta && meta\.url\)/g) || []
  assert.equal(uses.length, 2, 'both cards must funnel meta.url through safeUrl')
})

test('a reference that is not an image data URL or an http(s) URL is rejected', async () => {
  const defs = await registered()
  const image = defs.find((d) => d.name === 'muse_generate_image')
  const video = defs.find((d) => d.name === 'muse_generate_video')
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'not-a-url', 'ftp://host/x.png']) {
    await assert.rejects(
      () => image.execute({ prompt: 'x', reference_image_url: bad }, {}),
      /reference_image_url must/,
      `${bad} must be rejected`,
    )
  }
  await assert.rejects(
    () => video.execute({ prompt: 'x', first_frame_url: 'javascript:alert(1)' }, {}),
    /first_frame_url must/,
  )
})

test('a data URL that is not a base64 image is rejected', async () => {
  const defs = await registered()
  const image = defs.find((d) => d.name === 'muse_generate_image')
  for (const bad of [
    'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/png;base64,<script>',
    'data:image/svg+xml;base64,PHN2Zy8+',
  ]) {
    await assert.rejects(
      () => image.execute({ prompt: 'x', reference_image_url: bad }, {}),
      /reference_image_url must be a base64 data URL/,
      `${bad} must be rejected`,
    )
  }
})

test('an http and a png data URL both reach the gateway unchanged', async () => {
  const defs = await registered({ baseUrl: 'http://gateway.test' })
  const image = defs.find((d) => d.name === 'muse_generate_image')
  const original = globalThis.fetch
  const seen = []
  globalThis.fetch = async (url, options) => {
    seen.push({ url: String(url), body: JSON.parse(options.body) })
    return { ok: false, status: 500, statusText: 'boom', text: async () => '{"detail":"nope"}' }
  }
  try {
    await assert.rejects(
      () => image.execute({ prompt: 'x', reference_image_url: 'https://example.com/cat.png' }, {}),
      /muse2api 500/,
    )
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='
    await assert.rejects(
      () => image.execute({ prompt: 'x', reference_image_url: dataUrl }, {}),
      /muse2api 500/,
    )
  } finally {
    globalThis.fetch = original
  }
  assert.equal(seen.length, 2)
  assert.equal(seen[0].url, 'http://gateway.test/v1/images/edits')
  assert.equal(seen[0].body.image, 'https://example.com/cat.png')
  assert.equal(seen[1].body.image, 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==')
  assert.equal(seen[0].body.response_format, 'url')
})

test('a local reference must be absolute and one of the four image extensions', async () => {
  const { writeFile, mkdtemp } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(path.join(tmpdir(), 'muse-ref-'))
  const notImage = path.join(dir, 'secrets.txt')
  await writeFile(notImage, 'not an image')
  const defs = await registered()
  const image = defs.find((d) => d.name === 'muse_generate_image')
  await assert.rejects(
    () => image.execute({ prompt: 'x', reference_image_path: notImage }, {}),
    /reference_image_path must end in/,
  )
  await assert.rejects(
    () => image.execute({ prompt: 'x', reference_image_path: 'relative/cat.png' }, {}),
    /reference_image_path must be an absolute path/,
  )
})

test('a baseUrl that is not http(s) falls back to the default origin', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200 })
  try {
    for (const bad of ['file:///etc', 'javascript:alert(1)', 'example.com:18610']) {
      const def = (await registered({ baseUrl: bad })).find((d) => d.name === 'muse_configure')
      assert.equal((await def.execute({}, {})).baseUrl, 'http://127.0.0.1:18610', `${bad} must be ignored`)
    }
  } finally {
    globalThis.fetch = original
  }
})

test('both READMEs exist and offer the other language', async () => {
  const en = await read('README.md')
  const zh = await read('README.zh.md')
  assert.match(en, /\[简体中文\]\(README\.zh\.md\)/, 'README.md must link to the Chinese edition')
  assert.match(zh, /\[English\]\(README\.md\)/, 'README.zh.md must link to the English edition')
  assert.ok(en.trim().length > 2000, 'the English README is suspiciously short')
  assert.ok(zh.trim().length > 2000, 'the Chinese README is suspiciously short')
})

test('both detail documents exist and offer the other language', async () => {
  const zh = await read('docs/DETAIL.md')
  const en = await read('docs/DETAIL.en.md')
  assert.match(zh, /\[English\]\(DETAIL\.en\.md\)/)
  assert.match(en, /\[简体中文\]\(DETAIL\.md\)/)
})

test('every relative link in the READMEs resolves', async () => {
  for (const name of ['README.md', 'README.zh.md']) {
    const text = await read(name)
    const links = [...text.matchAll(/\]\((?!https?:|#)([^)\s]+)\)/g)].map((match) => match[1])
    assert.ok(links.length > 5, `${name} should carry several relative links`)
    for (const link of links) {
      const target = decodeURIComponent(link.split('#')[0])
      assert.ok(existsSync(path.join(root, target)), `${name}: ${link} does not resolve`)
    }
  }
})

