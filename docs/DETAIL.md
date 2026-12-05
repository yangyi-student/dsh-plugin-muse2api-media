# Muse 生图与生视频

> [English](DETAIL.en.md) · **简体中文**

把 [muse2api](https://github.com/czg86389-hub/muse2api)（或任何实现了同组接口的网关）的生图、生视频能力接进 DSH：
模型可以直接调用三个工具，结果以卡片的形式出现在对话里——图片内联显示，视频在卡片里直接播放。

![视频卡片](screenshot-video.png)

## 提供的工具

| 工具 | 作用 |
|---|---|
| `muse_generate_image` | 文生图 / 参考图改图。结果存成 DSH 的持久图片附件，对话里显示图片卡片；带参考图时走 `/v1/images/edits`。参考图可以是本地绝对路径，也可以是对话里的 data URL / http URL。 |
| `muse_generate_video` | 文生视频 / 首帧图生视频。提交异步任务后轮询到完成，返回媒体地址，卡片内直接播放；支持 `duration`、`aspect_ratio`、`first_frame_url`。 |
| `muse_configure` | 保存服务地址与 API Key，并顺手探活一次（`/healthz` + `/v1/models`）。 |

## 配置

默认值写在插件的 `cordis.patch.yml` 里：

```yaml
config:
  baseUrl: http://127.0.0.1:18610
  apiKey: ''
  imageModel: muse-image
  videoModel: muse-video
  imageTimeoutMs: 300000
  videoTimeoutMs: 900000
```

两种改法：

1. 让模型调用 `muse_configure`，参数 `base_url` 和 `api_key`；它会通过 profile 的配置编辑器写回，并验证连接。
2. 直接改 profile 的插件行配置（`baseUrl` / `apiKey` / 模型名 / 超时）。也支持环境变量 `MUSE2API_BASE_URL`、
   `MUSE2API_KEY`、`MUSE2API_IMAGE_MODEL`、`MUSE2API_VIDEO_MODEL` 作为兜底。

## 使用

对模型说「用 Muse 画一只在雨里的猫」或「生成一段 12 秒的竖屏街头舞者视频」，模型会调用对应工具；也可以直接点名工具。

## 限制

- 生成依赖网关在线，且后端账号池里有可用账号；网关离线时工具报 `muse2api is not reachable at …`。
- 视频长度由后端提示词约束，不是接口硬锁；后端偶尔会拒绝生成并只回文本，此时卡片红字显示失败原因与后端原话。
- 图片会作为图片附件进入对话历史。当前模型路由不接受图片输入时，图片仍显示在卡片里，工具只回文字与链接。
- 视频通过网关的 `/v1/media/…` 地址播放；网关需要支持 `Range`，否则进度条拖不动（仍可整包播放）。
- 单个视频最长等待 `videoTimeoutMs`（默认 15 分钟）；超时后返回任务 id，可稍后用接口查询。
