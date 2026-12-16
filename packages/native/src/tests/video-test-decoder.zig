const build_options = @import("build_options");
const video = @import("../video.zig");

const builtin_ffmpeg = if (build_options.video_ffmpeg_builtin) struct {
    extern fn ot_video_decoder_vtable_get() ?*const anyopaque;
    fn register() void {
        video.registerDecoder(ot_video_decoder_vtable_get()) catch unreachable;
    }
} else struct {
    fn register() void {}
};

/// Registers the FFmpeg decoder compiled into the native test binary, or skips when absent.
pub fn requireFfmpeg() error{SkipZigTest}!void {
    if (!build_options.video_ffmpeg_builtin) return error.SkipZigTest;
    builtin_ffmpeg.register();
}
