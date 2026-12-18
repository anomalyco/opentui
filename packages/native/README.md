# Native API

OpenTUI uses Context-owned scenes and Sessions for production rendering, including
text, editors, custom paint hooks, images, detached surfaces, and split output.
Standalone resources use the same checked ownership model without a terminal.

Read [Resources and ownership](https://opentui.com/docs/native/resources) for
resource bindings, text copy units, and scoped framebuffer access.
[Frames and output](https://opentui.com/docs/native/frames) defines mutation
admission, painted drafts, and transport completion.
[How Core uses native](https://opentui.com/docs/native/core) explains TypeScript
staging and resource ownership.
[Host I/O and time](https://opentui.com/docs/native/host-io-time) defines Context
file operations, Session deadlines, and native diagnostic clocks.

## API surfaces

- [`src/opentui.zig`](src/opentui.zig) is the public Zig module. It exports the
  checked `Context` API and raw Zig primitives, including `NativeRenderable`,
  `OptimizedBuffer`, text buffers, and pools. Callers manage the lifetimes of raw
  primitives. Importing a raw primitive does not add Context checks to it. The
  `CliRenderer` type is exported, but a renderer exists only as a Session's:
  borrow it with `Context.raw().getSessionRenderer`.
- [`include/opentui.h`](include/opentui.h) defines the checked `ot_*` C ABI for
  Contexts, Sessions, scenes, drawing, text, editors, styles, leases, clipboard,
  and diagnostics.
  The ABI is experimental and at version 2. Core renders through it.
- [`../core/src/zig.ts`](../core/src/zig.ts) supplies TypeScript wrappers over that
  checked ABI. Its checked signatures, callbacks, constants, and record layouts come
  from [`native-abi.generated.ts`](../core/src/native-abi.generated.ts).

## ABI generation and builds

Use C headers and libraries from the same revision. Set each versioned record's
exact `struct_size` and `abi_version`, and leave unused flags and reserved fields
zero. Follow the output and failure contract of each operation in the header.

From `packages/core`:

```sh
bun run generate:abi
bun run check:abi
bun run test:abi
```

[`scripts/native-abi.ts`](../core/scripts/native-abi.ts) uses Zig Translate-C and
[`scripts/native-abi.zig`](../core/scripts/native-abi.zig) reflection to derive scalar
widths, signatures, callback types, constants, record sizes, alignment, and field
offsets from the header. Pointer nullability, retention, address fields, and portable
`buffer`/`ptr` policy live in
[`scripts/native-abi-pointers.ts`](../core/scripts/native-abi-pointers.ts), because C
types cannot prove lifetimes. Review that metadata when ownership contracts change.
Do not edit generated bindings. `check:abi` detects stale output. Use
`bun run check:abi --all-targets` to also compare the layouts of all supported targets.
An unsupported record shape or calling convention fails the script. It does not
produce partial metadata. C compiler assertions also check complete function and
callback prototypes, record layouts, field types, and constant values. Translate-C
alone is not enough, because it can drop callback calling-convention attributes and
ignore `#pragma pack`.

From `packages/native`, `bun run build` installs the header and libraries under
`lib/<target>/` for the host target. Linux and macOS produce `libopentui.a` beside
the shared library. Windows produces `opentui-static.lib`, `opentui.lib` for DLL
imports, and `opentui.dll`. Static linkage also needs the platform libraries, and
on macOS the C++ runtime; the Linux archive carries its own, private libc++. The
Windows archive is built for MinGW and carries the parts of Zig's MinGW runtime
that MSVC lacks, among them libc++, so MSVC links it too: it also needs
`ntdll`, `user32`, `bcrypt`, and `legacy_stdio_definitions`. `zig build -Dall`
builds all supported targets.

The libraries also contain runtime code under its own notices, which a
program that ships them must carry: Yoga's layout engine (MIT,
[`THIRD_PARTY_LICENSES/YOGA`](THIRD_PARTY_LICENSES/YOGA), the vendored
`yoga/LICENSE`) and Zig's compiler-rt and standard library (MIT,
[`THIRD_PARTY_LICENSES/ZIG`](THIRD_PARTY_LICENSES/ZIG)) in all of them;
LLVM's libc++, libc++abi, and libunwind (Apache-2.0 WITH LLVM-exception,
[`THIRD_PARTY_LICENSES/LLVM`](THIRD_PARTY_LICENSES/LLVM)) in the Windows and
Linux ones; and on Windows the MinGW-w64 runtime (ZPL 2.1,
[`THIRD_PARTY_LICENSES/MINGW-W64`](THIRD_PARTY_LICENSES/MINGW-W64)) with its
gdtoa number conversion ([`THIRD_PARTY_LICENSES/GDTOA`](THIRD_PARTY_LICENSES/GDTOA)).
The release archives and npm packages ship them as `LICENSE-YOGA`,
`LICENSE-ZIG`, `LICENSE-LLVM`, `LICENSE-MINGW-W64`, and `LICENSE-GDTOA`.

`libopentui` contains no FFmpeg code. Optional FFmpeg decoding is built as a separate shared library
(`libopentui-video`) exporting `ot_video_decoder_vtable_get` and matching `include/opentui-video.h`.
`bun run build` prepares FFmpeg with [`scripts/build-ffmpeg.ts`](scripts/build-ffmpeg.ts) (cached under
`.cache/ffmpeg`); pass `-Dvideo=false` to skip `libopentui-video` or `-Drequire-video` to require it.
Targets outside the FFmpeg build configuration build `libopentui` without `libopentui-video`.
[`src/vendor/ffmpeg/README.md`](src/vendor/ffmpeg/README.md) lists the pinned sources, licenses, and how
to rebuild `libopentui-video` with a modified FFmpeg.
`zig build -Dlibrary-target=<target>` builds one target.

```sh
zig build test-abi --summary all
```

This command runs the C fixture against the static and shared libraries on the host.
An unfiltered `bun run test` runs it too. On a glibc Linux host, the fixture targets
glibc 2.17. `check:abi --all-targets` checks layouts for all eight supported targets.
`check:abi` does not test macOS or Windows runtime linkage or terminal behavior.

The external [`examples/hello`](examples/hello) package imports the public Zig module
without JavaScript.
