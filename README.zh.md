<div align="center">

<sub>[English](README.md) · **简体中文**</sub>

# dsh-plugin-muse2api-media

**给 DeepSeek Harness 的生图与生视频插件 —— 结果是真的卡片，不是一条链接。**

[![License: MIT](https://img.shields.io/badge/license-MIT-2ea44f.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-43853d.svg)](package.json)
[![DeepSeek Harness](https://img.shields.io/badge/DSH-0.2.2--rc.5-4B5563.svg)](https://harness.deepseek.com)
[![muse2api](https://img.shields.io/badge/muse2api-1.6.12-6366F1.svg)](https://github.com/czg86389-hub/muse2api)
[![Tests](https://img.shields.io/badge/tests-20%20passing-2ea44f.svg)](test/manifest.test.js)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](CONTRIBUTING.md)

[快速开始](#快速开始) · [工具](#工具) · [配置](#配置) · [后端契约](#后端契约) · [实现方式](#实现方式) · [安全](#安全姿态) · [常见问题](#常见问题)

</div>

![生成的 12 秒视频在卡片里直接播放](docs/screenshot-video.png)

## 为什么要有这个插件

返回一个 URL 不叫做「生成完了」。这个插件让媒体真的**落地**：

| | |
|---|---|
| 🖼️ **图就是图** | 图片写进 DSH 的持久附件仓库，内联显示；模型支持图片输入时，后续轮次也能看见它。 |
| 🎬 **片子真的能播** | 卡片里是原生 `<video controls>` 播放器，能拖进度、调音量、全屏 —— 不是一条 Markdown 链接。 |
| 🪄 **参考图双向可用** | 改图、拿图当首帧动起来：本地路径、data URL、http URL 三种都收。 |
| 🧯 **失败看得见** | 生成被拒时，卡片红字摊出网关的原话，而不是永远转圈。 |

## 这个插件是为哪两个项目做的

它是两个具体开源软件之间的黏合剂：一个负责装，一个负责跑。

| 目标项目 | 验证版本 | 角色 |
|---|---|---|
| **[DeepSeek Harness](https://harness.deepseek.com)**（`@deepseek-ai/dsh-*`） | `0.2.2-rc.5` | 宿主程序。提供工具注册表（`ctx.tools.register`）、`tool.call.toolview` 槽系统，以及这个插件渲染进去的对话界面。 |
| **[czg86389-hub/muse2api](https://github.com/czg86389-hub/muse2api)** | `1.6.12` | 工具真正调用的那个开源网关：把 Muse.ai 封装成 OpenAI 兼容接口，提供 `/v1/images/generations`、`/v1/images/edits`、`/v1/videos`、`/v1/media/…`。 |

`dsh-plugin-muse2api-media` 自己是一个独立仓库：它不是这两个项目的一部分，也不需要 fork 任何一个 —— DSH 把它当普通
profile 插件包加载，muse2api 那边只看到正常的 HTTP 请求。任何实现了[后端契约](#后端契约)的网关都可以替代 muse2api。

## 快速开始

**1 · 先把网关跑起来。** 装 [muse2api](https://github.com/czg86389-hub/muse2api)，在它的管理页导一个账号进去，记下地址
（`http://127.0.0.1:18610`）和 `m2a_…` 开头的 API Key。

**2 · 把插件链进 DSH profile。**

```bash
git clone https://github.com/yangyi-student/dsh-plugin-muse2api-media.git
cd ~/.dsh/profiles/desktop
pnpm add link:/absolute/path/to/dsh-plugin-muse2api-media
```

把 `"dsh-plugin-muse2api-media"` 加进该 profile `package.json` 的 `dsh.profile.bundles`，重启 DSH。（也可以在 DSH 的插件
管理器里安装这个包再启用。）

**3 · 指向网关。** 直接吩咐模型：

> 把 Muse 工具指向 `http://127.0.0.1:18610`，key 是 `m2a_…`

它会调 `muse_configure`，通过 profile 配置编辑器写回，并验证 `/healthz` 和 `/v1/models`。然后正常提需求就行：

> 画一只在雨里的猫，16:9
>
> 生成一个 12 秒的竖屏视频，黄昏街头一对舞者

## 工具

| 工具 | 作用 | 参考图入参 |
|---|---|---|
| `muse_generate_image` | 文生图、参考图改图。图片存成 DSH 持久附件并内联显示。 | `reference_image_path` · `reference_image_url` |
| `muse_generate_video` | 文生视频、首帧图生视频。提交任务、轮询到完成、卡片里播放。 | `first_frame_path` · `first_frame_url` |
| `muse_configure` | 保存 `baseUrl` / `apiKey` 并验证连接。 | — |

视频工具另收 `duration`（秒）和 `aspect_ratio`（`9:16`、`16:9`）；图片工具可选 `size`。

### 卡片状态

| 状态 | 图片卡 | 视频卡 |
|---|---|---|
| 运行中 | 「正在生成图片…」 | 「正在生成视频…」 |
| 成功 | 内联图片 · `宽×高` · 提示词 · **打开原图** | `<video controls>` · 提示词 · 体积 · 时长 · **打开视频** |
| 失败 | 红字**图片生成失败** + 网关原话 | 红字**视频生成失败** + 网关原话 |

调用失败时不会持久化 `presentationMeta`，所以两张卡片都会退回去读记录的正文，把网关说的话摊出来。没有这层回退，失败的
调用会一直停在「正在生成…」。

## 配置

<details>
<summary><b><code>cordis.patch.yml</code> 里的默认值</b></summary>

```yaml
config:
  baseUrl: http://127.0.0.1:18610   # 末尾的斜杠会被裁掉
  apiKey: ''                        # m2a_… ；留空表示不带 Authorization
  imageModel: muse-image            # 模型名原样转给网关
  videoModel: muse-video
  imageTimeoutMs: 300000            # 5 分钟
  videoTimeoutMs: 900000            # 15 分钟
```

</details>

三种改法，按方便程度排序：

1. **直接吩咐模型** —— 它调 `muse_configure`（`base_url` / `api_key`），写回 profile 配置并验证。
2. **在 DSH 插件设置页改这一行**（模型名、超时都在这里）。
3. **环境变量兜底**，仅在行配置留空时生效：`MUSE2API_BASE_URL`、`MUSE2API_KEY`、`MUSE2API_IMAGE_MODEL`、
   `MUSE2API_VIDEO_MODEL`。

手写 profile 行的示例在 [`examples/profile-row.yml`](examples/profile-row.yml)。

## 实现方式

```mermaid
flowchart LR
  M[模型] -- 工具调用 --> H["Host 半边<br/>index.js"]
  H -- "HTTP + Bearer" --> G["muse2api<br/>网关"]
  G -- "字节 / 任务状态" --> H
  H -- "presentationMeta" --> C["浏览器半边<br/>client.js"]
  C -- "tool.call.toolview" --> K[对话卡片]
```

- **Host 半边**（`index.js`）在 `ctx.tools.register` 上注册三个裸 JSON Schema 工具 —— 和 MCP server 注册的形状一致，因为
  profile 里安装的包解析不到 `@deepseek-ai/dsh-tools`。图片通过 `ctx.get('attachments')` 落库。
- **浏览器半边**（`client.js`）是以包名为 id 注册进 `window.__ModuleLoader__` 的懒工厂，再按工具名注册到
  `tool.call.toolview` 槽。它只渲染 React 节点，不在自己的 slot 之外碰 DOM。
- **`presentationMeta`** 是 `execute()` 到卡片的唯一通道；卡片不解析给模型看的那段文字。

## 后端契约

把 `baseUrl` 指向任何实现了下面这组接口的服务即可。JSON over HTTP，可带 `Authorization: Bearer <apiKey>`。

| 调用 | 请求 | 插件读取的响应 |
|---|---|---|
| `POST /v1/images/generations` | `{model, prompt, response_format:"url", size?}` | `{data:[{url}]}` 或 `{data:[{b64_json}]}` |
| `POST /v1/images/edits` | `{model, prompt, response_format:"url", image:"data:image/…;base64,…"}` | 同上 |
| `POST /v1/videos` | `{model, prompt, duration?, aspect_ratio?, image?}` | `{id}`（或 `task_id`），可带 `status` |
| `GET /v1/videos/{id}` | — | `{status:"queued"\|"running"\|"completed"\|"failed", url}`（也认 `result.url`、`video.url`） |
| `GET /v1/media/{name}` | — | 原始字节 + 正确的 `Content-Type`；支持 `Range`(206) 才能拖进度条 |
| `GET /healthz` | — | 网关在线时返回 `200` |
| `GET /v1/models` | — | 只用来区分「key 被拒」和「服务挂了」 |

## 安全姿态

- **只跟一个源通信。** 插件只访问 `baseUrl`。没有遥测、没有统计、没有 CDN、没有第三方请求。
- **Key 留在 Host。** 从行配置或环境变量读取，只作为 `Authorization` 头发给网关；浏览器半边看不到它，会话日志里也没有它。
- **源被钉死在 http(s)。** `baseUrl` 不是绝对 http(s) URL 时回落到默认值，`file:` 之类的值不会把每次请求变成一次本地读。
- **参考图有边界。** data URL 必须是 base64 的 `png`/`jpeg`/`webp`/`gif` 且不超过 16 MiB；本地路径必须是绝对路径、这四种
  扩展名之一、普通文件，并且在**读之前**就卡住大小。
- **URL 查协议。** 参考图、返回的媒体地址、卡片链接必须是 `http(s)`（或同源绝对路径）；`javascript:`、`file:` 之类在
  进入 `fetch`、`src`、`href` 之前就被拒掉。
- **网关载荷有上限。** 内联 base64 和下载字节都有上限，坏掉或恶意的网关撑不爆 Host 进程。

细节与上报方式见 [SECURITY.md](SECURITY.md)。

## 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `muse2api is not reachable at …` | `baseUrl` 写错、服务没起、被防火墙挡了 | `curl <baseUrl>/healthz`；重跑 `muse_configure` |
| `muse2api 401 …` | 没配 key 或 key 被拒 | 填 `apiKey` / `MUSE2API_KEY` |
| `reference_image_url must use http or https` | 传了 `javascript:` / `file:` 之类 | 换成真实 URL 或 data URL |
| `reference_image_path must end in …` | 不是 png/jpeg/webp/gif | 先转个格式 |
| 卡片一直停在「正在生成…」 | 老版本没有失败回退 | 升级到 `1.0.0` 及以上 |
| 视频能放但拖不动 | 网关的 `/v1/media/…` 不支持 `Range` | 网关开 `Range`，或接受整包下载后播放 |
| 模型只回文字、不调工具 | 当前模型路由没有工具能力 | 换一个支持工具调用的模型 |

## 开发

```bash
npm run check     # node --check 两个半边
npm test          # node --test：清单一致性、工具注册、入参校验、配置解析
npm run pack:check
```

测试跑在假 Cordis 上下文和桩 `fetch` 上，不需要 DSH 实例、也不需要网关。CI 在 Linux 上用 Node 20 / 22 / 24 跑同样三条
命令。开 PR 前读一下 [CONTRIBUTING.md](CONTRIBUTING.md) —— 里面列着让卡片老实的那几条不变量。

## 许可

[MIT](LICENSE) © yangyi-student

<div align="center">

如果这个插件帮你省掉了一屏幕死链接，点个 ⭐ 能让别人也找到它。

<sub>Read this in [English](README.md)</sub>

</div>
