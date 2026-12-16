# @opentui/video

Optional FFmpeg video decoder plugin for [OpenTUI](https://opentui.com). It enables H.264/AAC MP4 playback in `VideoRenderable` (and React/Solid `<video>`) without bundling FFmpeg into `@opentui/core`.

## Usage

```bash
bun add @opentui/video
```

```ts
import { enableVideo } from "@opentui/video"
import { VideoRenderable, createCliRenderer } from "@opentui/core"

await enableVideo()
const renderer = await createCliRenderer()
const video = new VideoRenderable(renderer, { source: "./clip.mp4", autoplay: true })
renderer.root.add(video)
```

Pass a path to `enableVideo(path)` or set `OPENTUI_VIDEO_LIB_PATH` to load a specific shared library (for example, a sidecar next to a `bun build --compile --external '@opentui/video-*'` executable).

## License

This wrapper package is MIT-licensed. Its prebuilt `@opentui/video-<platform>` optional packages statically link a minimal decode-only FFmpeg build licensed under `LGPL-2.1-or-later` and ship the base MIT `LICENSE`, `LICENSE-FFMPEG`, `FFMPEG-SOURCE.md`, `LICENSE-ZLIB`, and runtime `LICENSE-*` notices.
