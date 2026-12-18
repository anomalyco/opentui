# opentui-sys

Raw FFI declarations for [OpenTUI](https://opentui.com)'s checked C ABI
(`opentui.h`), generated from the header. The safe API is
[`opentui`](https://crates.io/crates/opentui); most apps never use this crate
directly. Versions 0.9.4 and 0.9.5 were published as `anomalyco-opentui-sys`.

## The native library

The crate links OpenTUI's native library but does not build it. Download
`opentui-native-v<version>-<platform>.zip` from the
[GitHub release](https://github.com/anomalyco/opentui/releases) with the same
version as the crate, extract it into a directory of its own, and set
`OPENTUI_LIB_DIR` to that directory's absolute path. The build fails if the
archive's `opentui.h` differs from the header the declarations were generated
from. [Install, link, and ship](https://opentui.com/docs/bindings/rust/install)
has the details.

## Licenses

The crate and `libopentui` are MIT-licensed and contain no FFmpeg code.
This crate carries copies of the Yoga, Zig, LLVM, MinGW-w64, and gdtoa notices;
ship the release archive's `LICENSE-*` files with an app that links OpenTUI
statically or ships `opentui.dll`.

Optional FFmpeg video decoding ships separately as `opentui-video-v<version>-<platform>.zip`
under `LGPL-2.1-or-later`, carrying `libopentui-video.{so,dylib}` (or `opentui-video.dll`),
`opentui-video.h`, `LICENSE-FFMPEG`, `FFMPEG-SOURCE.md`, and `LICENSE-ZLIB`.
Load it at runtime with `unsafe { opentui::load_video_decoder(path) }` (or register a custom decoder
vtable with `opentui::register_video_decoder`). Without a registered decoder, opening a
video reports that decoding is unavailable.
