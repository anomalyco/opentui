const std = @import("std");
const testing = std.testing;
const c = @import("context_abi_c");
const audio = @import("../audio.zig");
const video = @import("../video.zig");
const video_decoder = @import("video-test-decoder.zig");
const image = @import("../image.zig");
const context = @import("../context.zig");
const scene = @import("../scene.zig");
const renderer = @import("../renderer.zig");
const Fixture = @import("scene_fixture_test.zig").Fixture;
const test_env = @import("test-env.zig");

const asset = "../core/src/tests/fixtures/video/testsrc-160x90-24fps-2s.mp4";
const video_only_asset = "../core/src/tests/fixtures/video/testsrc-160x90-24fps-2s-video-only.mp4";
const missing = "../core/src/tests/fixtures/video/missing.mp4";
const frame_us: u32 = 41_667;

fn openAsset(external_audio: bool) !*video.Video {
    var detail: [256]u8 = undefined;
    return video.Video.open(testing.allocator, asset, external_audio, &detail);
}

// Mixing pulls the PCM stream as an output device would.
fn mix(value: *video.Video, frames: u32) !void {
    const output = try testing.allocator.alloc(f32, @as(usize, frames) * 2);
    defer testing.allocator.free(output);
    try testing.expectEqual(audio.Status.ok, value.mixOffline(output, frames));
}

// The PCM stream converts queued input on its own worker; wait until it can start.
fn prebuffer(value: *video.Video) !void {
    for (0..2000) |_| {
        _ = try value.update(0);
        if (value.audioStats().?.buffered_frames >= 12_000) return;
        std.Io.sleep(testing.io, .fromMilliseconds(1), .awake) catch {};
    }
    return error.TestUnexpectedResult;
}

test "video open reports metadata and decodes the first frame natively" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    try testing.expectEqual(@as(u32, 160), value.info.width);
    try testing.expectEqual(@as(u32, 90), value.info.height);
    try testing.expectEqual(@as(u32, 1), value.info.has_audio);
    try testing.expectEqual(@as(u32, 48_000), value.info.audio_sample_rate);
    try testing.expectEqual(@as(u32, 2), value.info.audio_channels);
    try testing.expect(value.info.duration_us >= 1_900_000 and value.info.duration_us <= 2_100_000);

    _ = try value.configureOutput(80, 45, false, null);
    try testing.expect(try value.update(0));
    const state = value.getState();
    try testing.expectEqual(@as(u32, 1), state.has_frame);
    try testing.expectEqual(@as(i64, 0), state.frame_pts_us);
    const frame = value.current_image.?;
    try testing.expectEqual(@as(u32, 80), frame.width());
    try testing.expectEqual(@as(u32, 45), frame.height());
    try testing.expectEqual(@as(u32, 0), frame.metadata.has_alpha);

    // At its own size a clip takes swscale's unscaled converter, whose SIMD stores pass the end of
    // a 170-pixel row; run under Valgrind, this wrote past the RGBA buffer.
    var detail: [256]u8 = undefined;
    const odd = try video.Video.open(testing.allocator, "../core/src/tests/fixtures/video/odd-width-170x96.mp4", true, &detail);
    defer odd.deinit();
    _ = try odd.configureOutput(170, 96, false, null);
    try testing.expect(try odd.update(0));
    try testing.expectEqual([2]u32{ 170, 96 }, [2]u32{ odd.current_image.?.width(), odd.current_image.?.height() });
    // The left column is red from row 8: a tight row lets one slice thread's overrun land on the
    // first pixels of the next slice's first row.
    for (16..96) |y| try testing.expect(odd.current_image.?.pixels[y * 170 * 4] > 128 and odd.current_image.?.pixels[y * 170 * 4 + 1] < 128);
    // Its bottom row crosses the colour bars: red, yellow, cyan. A wrong stride shears it away.
    const bottom = odd.current_image.?.pixels[95 * 170 * 4 ..];
    for ([_]struct { usize, [3]bool }{ .{ 0, .{ true, false, false } }, .{ 84, .{ true, true, false } }, .{ 169, .{ false, true, true } } }) |bar| {
        for (0..3) |channel| try testing.expectEqual(bar[1][channel], bottom[bar[0] * 4 + channel] > 128);
    }
    // cover into 170x48 converts the same rows into a scratch buffer and keeps the middle half;
    // both paths read padded rows through their own strides.
    const whole = try testing.allocator.dupe(u8, odd.current_image.?.pixels);
    defer testing.allocator.free(whole);
    _ = try odd.configureOutput(170, 48, true, null);
    try testing.expect(try odd.update(0));
    try testing.expectEqualSlices(u8, whole[24 * 170 * 4 ..][0 .. 48 * 170 * 4], odd.current_image.?.pixels);
}

test "video open failures expose the native error detail" {
    try video_decoder.requireFfmpeg();
    var detail: [256]u8 = undefined;
    try testing.expectError(error.OpenFailed, video.Video.open(testing.allocator, missing, false, &detail));
    try testing.expect(std.mem.sliceTo(&detail, 0).len > 0);
    try testing.expectError(error.InvalidArgument, video.Video.open(testing.allocator, "", false, &detail));
}

test "video frames reuse pooled images and skip busy ones" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(try value.update(0));
    const first = value.current_image.?;

    // A drawn frame stays busy while a buffer retains it.
    first.retain();
    try testing.expect(try value.update(frame_us));
    try testing.expect(value.current_image.? != first);
    try testing.expectEqual(@as(u32, 2), first.ref_count);
    first.deinit();

    // Released pool images are refreshed in place instead of reallocated.
    var seen = std.ArrayList(*image.Image).empty;
    defer seen.deinit(testing.allocator);
    for (2..12) |index| {
        try testing.expect(try value.update(@intCast(index * frame_us)));
        const current = value.current_image.?;
        if (std.mem.findScalar(*image.Image, seen.items, current) == null) try seen.append(testing.allocator, current);
    }
    try testing.expect(seen.items.len <= 4);
}

test "video production drops frames while every pooled image is busy" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    var held: [4]*image.Image = undefined;
    for (&held, 0..) |*slot, index| {
        try testing.expect(try value.update(@intCast(index * frame_us)));
        slot.* = value.current_image.?;
        slot.*.retain();
    }
    const serial = value.state.frame_serial;
    try testing.expect(!try value.update(4 * frame_us));
    try testing.expectEqual(serial, value.state.frame_serial);
    try testing.expect(!try value.prepare(5 * frame_us));
    for (held) |frame| frame.deinit();
    try testing.expect(try value.update(4 * frame_us));
}

test "video frame preparation runs asynchronously and the scheduler presents at its deadline" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(try value.update(0));
    try testing.expect(try value.prepareNext(frame_us));
    try value.drainPreparation();
    const prepared_pts = value.state.prepared_pts_us;
    try testing.expect(prepared_pts > 0);
    const presented = value.state.frame_serial;

    try value.schedule(0, frame_us);
    try testing.expectEqual(presented, value.state.frame_serial);
    try value.schedule(prepared_pts, frame_us);
    try testing.expect(value.state.frame_serial != presented);
    try testing.expectEqual(prepared_pts, value.state.frame_pts_us);
    try testing.expectEqual(@as(i64, -1), value.state.prepared_pts_us);
}

test "video seek clears the prepared slot" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(try value.update(0));
    try testing.expect(try value.prepare(frame_us));
    try value.drainPreparation();
    try value.seek(500_000);
    try testing.expect(value.prepared_image == null);
    try testing.expectEqual(@as(u32, 0), value.state.has_frame);
    try testing.expect(try value.update(500_000));
    try testing.expect(value.state.frame_pts_us <= 500_000 and value.state.frame_pts_us > 500_000 - frame_us);
}

test "video shows the last frame at the end of the stream" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(try value.update(value.info.duration_us));
    try testing.expect(value.state.frame_pts_us >= value.info.duration_us - frame_us);
}

test "video audio streams PCM through the audio stream path and drives the media clock" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    value.play();
    try prebuffer(value);
    var state = value.getState();
    try testing.expectEqual(@as(u32, 1), state.buffering);
    try testing.expectEqual(@as(i64, 0), state.current_time_us);

    try mix(value, 4800);
    state = value.getState();
    try testing.expectEqual(@as(u32, 1), state.audio_active);
    try testing.expectEqual(@as(u64, 4800), state.audio_consumed_frames);
    try testing.expectEqual(@as(i64, 100_000), state.current_time_us);
    try testing.expect(state.audio_produced_frames >= 12_000);

    // Pausing suspends the mixer, so the clock and queued PCM hold.
    value.pause();
    value.syncAudio();
    try mix(value, 4800);
    try testing.expectEqual(@as(u64, 4800), value.getState().audio_consumed_frames);
    value.play();
    value.syncAudio();
    try mix(value, 4800);
    try testing.expectEqual(@as(i64, 200_000), value.getState().current_time_us);
}

test "video mute outputs silence while the clock advances" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    try value.setMuted(true);
    value.play();
    try prebuffer(value);
    var output: [9600]f32 = undefined;
    try testing.expectEqual(audio.Status.ok, value.mixOffline(&output, 4800));
    for (output) |sample| try testing.expectEqual(@as(f32, 0), sample);
    try testing.expectEqual(@as(i64, 100_000), value.getState().current_time_us);
}

test "video seek replaces queued PCM and restarts the clock at the target" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    value.play();
    try prebuffer(value);
    try mix(value, 4800);
    // A quarter period of the 440 Hz sine into the second: the new stream starts at a peak.
    try value.seek(1_000_568);
    var state = value.getState();
    try testing.expectEqual(@as(u64, 0), state.audio_consumed_frames);
    try testing.expectEqual(@as(u64, 0), state.audio_produced_frames);
    try prebuffer(value);
    var output: [9600]f32 = undefined;
    try testing.expectEqual(audio.Status.ok, value.mixOffline(&output, 4800));
    state = value.getState();
    try testing.expectEqual(@as(i64, 1_100_568), state.current_time_us);
    // It fades in from silence instead of stepping to the peak; the sine's own step is 0.0056.
    var previous: f32 = 0;
    for (output) |sample| {
        try testing.expect(@abs(sample - previous) < 0.01);
        previous = sample;
    }
}

// Seeks while the audio thread refills: a seek repositions the audio decoder only between
// refills, so the new stream holds every frame from the target to the end.
test "video seeks during audio refills keep every frame of the new position" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    value.play();
    for (0..50) |index| try value.seek(if (index % 2 == 0) 0 else 1_800_000);
    for (0..2000) |_| {
        if (value.getState().audio_produced_frames >= 9_600) break;
        sleepMs(1);
    }
    sleepMs(20);
    try testing.expectEqual(@as(u64, 9_600), value.getState().audio_produced_frames);
}

test "video external audio decodes PCM through manual reads" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(value.audio_engine == null);
    var samples: [4096 * 2]f32 = undefined;
    var total: u64 = 0;
    var peak: f32 = 0;
    while (true) {
        const frames = try value.readAudio(&samples, 4096);
        if (frames == 0) break;
        for (samples[0 .. frames * 2]) |sample| peak = @max(peak, @abs(sample));
        total += frames;
    }
    try testing.expect(total >= 90_000 and total <= 100_000);
    try testing.expect(peak > 0.05);

    const owned = try openAsset(false);
    defer owned.deinit();
    try testing.expectError(error.InvalidArgument, owned.readAudio(&samples, 4096));
}

test "video output reconfiguration keeps the current frame presentable" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(try value.update(0));
    const before = value.current_image.?;
    _ = try value.configureOutput(40, 20, true, null);
    try testing.expectEqual(before, value.current_image.?);
    try testing.expectEqual(@as(u32, 1), value.state.has_frame);
    try testing.expect(try value.update(0));
    try testing.expectEqual(@as(u32, 40), value.current_image.?.width());
    try testing.expectEqual(@as(u32, 20), value.current_image.?.height());
}

test "video experimental hardware decoding matches software or falls back to it" {
    try video_decoder.requireFfmpeg();
    if (@import("builtin").os.tag == .windows) return error.SkipZigTest;
    const saved = try test_env.save(&.{"OPENTUI_EXPERIMENTAL_VIDEO_HWACCEL"});
    defer saved.restore();
    // macOS decodes through VideoToolbox; other platforms keep software decoding.
    test_env.set("OPENTUI_EXPERIMENTAL_VIDEO_HWACCEL", "1");
    const hardware = openAsset(false);
    test_env.set("OPENTUI_EXPERIMENTAL_VIDEO_HWACCEL", "0");
    const accelerated = try hardware;
    defer accelerated.deinit();
    _ = try accelerated.configureOutput(64, 96, false, null);
    try testing.expect(try accelerated.update(500_000));

    // H.264 reconstruction is bit-exact, so both paths produce the same pixels.
    const software = try openAsset(false);
    defer software.deinit();
    _ = try software.configureOutput(64, 96, false, null);
    try testing.expect(try software.update(500_000));
    try testing.expectEqualSlices(u8, software.current_image.?.pixels, accelerated.current_image.?.pixels);
}

const frame_options: scene.FrameOptions = .{
    .background = .{ 0, 0, 0, 255 },
    .use_mouse = false,
    .excluded_hit_num = 0,
    .max_layout_rounds = 8,
    .max_host_requests = 64,
};

fn videoNode(f: Fixture) !context.Handle {
    const node = try f.owner.sceneCreateNode(f.id, c.OT_SCENE_VIDEO, 2);
    try f.owner.sceneSetStyle(node, 4, 0, 0, 1, 8, 1);
    try f.owner.sceneSetStyle(node, 4, 1, 0, 1, 4, 1);
    try f.owner.sceneMoveNode(node, f.root, 0);
    return node;
}

fn playerOf(f: Fixture, node: context.Handle) !*video.Player {
    return (try f.owner.raw().getRenderable(node)).scene_node.?.control.video.player.?;
}

fn paint(f: Fixture) !void {
    if (f.state.painted) |painted| try f.owner.sceneFrameCancel(f.id, painted.ticket.frame_id);
    _ = try f.step(null, frame_options, c.OT_SCENE_FRAME_DONE, null);
}

test "video scene nodes paint the current frame through the image path" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    try f.owner.sceneSetVideo(node, .fill, null);
    // Nothing paints before a source opens.
    try paint(f);
    const info = try f.owner.videoOpen(node, asset, true);
    try testing.expectEqual(@as(u32, 160), info.width);
    try paint(f);
    const value = try playerOf(f, node);
    const frame = value.video.current_image.?;
    // Without a pixel resolution a cell counts as 2x4 pixels.
    try testing.expectEqual(@as(u32, 16), frame.width());
    try testing.expectEqual(@as(u32, 16), frame.height());
    try testing.expect(frame.render_id != 0);
    // The painted buffer retains the frame, so the decoder skips it until release.
    try testing.expect(frame.ref_count > 1);
    try testing.expectEqual(@as(usize, 1), f.cli.getNextBuffer().image_placements.items.len);
}

// A crop converts only its region of each frame: at 1:1 the frame equals that part of the
// whole source. pixels names the source part of a 1:1 frame.
test "video scene crop decodes only the source region" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    const whole = try openAsset(true);
    defer whole.deinit();
    _ = try whole.configureOutput(160, 90, false, null);
    try testing.expect(try whole.update(0));
    const Region = image.Region;
    const Row = struct { fit: image.Fit, crop: ?Region, size: [2]u32, pixels: ?Region = null };
    // The node is 16x16 pixels: 8x4 cells of 2x4.
    for ([_]Row{
        .{ .fit = .fill, .crop = null, .size = .{ 16, 16 } },
        .{ .fit = .fill, .crop = .{ .left = 0, .top = 0, .width = 160, .height = 90 }, .size = .{ 16, 16 } },
        .{ .fit = .fill, .crop = .{ .left = 0, .top = 0, .width = 16, .height = 16 }, .size = .{ 16, 16 }, .pixels = .{ .left = 0, .top = 0, .width = 16, .height = 16 } },
        .{ .fit = .fill, .crop = .{ .left = 144, .top = 74, .width = 16, .height = 16 }, .size = .{ 16, 16 }, .pixels = .{ .left = 144, .top = 74, .width = 16, .height = 16 } },
        // At odd offsets 4:2:0 chroma starts with the sample that covers the edge, so only the size is exact.
        .{ .fit = .fill, .crop = .{ .left = 3, .top = 5, .width = 16, .height = 16 }, .size = .{ 16, 16 } },
        // swscale converts a 1x1 frame on another path, which rounds differently.
        .{ .fit = .fill, .crop = .{ .left = 159, .top = 89, .width = 1, .height = 1 }, .size = .{ 1, 1 } },
        // Rows narrower than a SIMD store: swscale writes whole vectors past the last pixel.
        .{ .fit = .fill, .crop = .{ .left = 10, .top = 10, .width = 2, .height = 2 }, .size = .{ 2, 2 } },
        .{ .fit = .cover, .crop = .{ .left = 29, .top = 79, .width = 88, .height = 4 }, .size = .{ 4, 4 } },
        // The decode size stays within the region: 7/16 of the node.
        .{ .fit = .fill, .crop = .{ .left = 9, .top = 1, .width = 7, .height = 11 }, .size = .{ 7, 7 } },
        // A region outside the source shows the whole source.
        .{ .fit = .fill, .crop = .{ .left = 150, .top = 80, .width = 16, .height = 16 }, .size = .{ 16, 16 } },
        .{ .fit = .fill, .crop = .{ .left = 0, .top = 0, .width = 161, .height = 1 }, .size = .{ 16, 16 } },
        // fit fits the region's aspect: 80x20 shows as 8x1 cells.
        .{ .fit = .fit, .crop = .{ .left = 40, .top = 30, .width = 80, .height = 20 }, .size = .{ 16, 4 } },
        // cover crops the centre of the region: 32x16 into 16x16 keeps its middle half.
        .{ .fit = .cover, .crop = .{ .left = 40, .top = 30, .width = 32, .height = 16 }, .size = .{ 16, 16 }, .pixels = .{ .left = 48, .top = 30, .width = 16, .height = 16 } },
    }) |row| {
        // Setting the video keeps the crop.
        try f.owner.sceneSetCrop(node, row.crop);
        try f.owner.sceneSetVideo(node, row.fit, null);
        try paint(f);
        const frame = value.video.current_image.?;
        try testing.expectEqual(row.size, [2]u32{ frame.width(), frame.height() });
        // The same output again publishes no new frame.
        const published = value.video.published;
        try paint(f);
        try testing.expectEqual(published, value.video.published);
        const part = row.pixels orelse continue;
        for (0..part.height) |y| {
            const offset = ((part.top + y) * 160 + part.left) * 4;
            try testing.expectEqualSlices(u8, whole.current_image.?.pixels[offset..][0 .. part.width * 4], frame.pixels[y * part.width * 4 ..][0 .. part.width * 4]);
        }
    }
    // A clip at its own size takes swscale's unscaled path without a crop, too.
    var detail: [256]u8 = undefined;
    const odd = try video.Video.open(testing.allocator, "../core/src/tests/fixtures/video/odd-width-170x96.mp4", true, &detail);
    defer odd.deinit();
    _ = try odd.configureOutput(170, 96, false, null);
    try testing.expect(try odd.update(0));
    try testing.expectEqual(@as(u32, 170), odd.current_image.?.width());
    // A change while playing applies to the next paint, and playback goes on.
    value.video.failAudio("test");
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    try f.owner.sceneSetCrop(node, .{ .left = 10, .top = 10, .width = 8, .height = 8 });
    try paint(f);
    try testing.expectEqual([2]u32{ 8, 8 }, [2]u32{ value.video.current_image.?.width(), value.video.current_image.?.height() });
    const state = try f.owner.videoGetState(node);
    try testing.expect(state.playing and !state.failed);
}

// A playing video changes its cells without any scene input changing, so retained paint must
// never keep its rows. Its first decoded frame can arrive after paints that placed no image.
test "video scene repaints every committed frame while playing" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    try f.owner.sceneSetDebugFlags(f.id, c.OT_SCENE_DEBUG_VERIFY);
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    value.video.failAudio("test");
    try f.owner.videoControl(node, video.Player.play, .{});
    var shown: [2]u32 = .{ 0, 0 };
    for (0..400) |_| {
        const done = try f.step(null, frame_options, c.OT_SCENE_FRAME_DONE, null);
        try testing.expect(f.state.frame_work.full_path_reasons & renderer.FrameWork.full_path_images != 0);
        _ = try f.owner.sceneFrameCommit(f.id, done, false);
        var bytes: [4096]u8 = undefined;
        while (try f.owner.readOutput(f.id, &bytes)) |ticket| try f.owner.completeOutput(f.id, ticket, .written);
        if (value.video.current_image) |frame| {
            if (shown[0] == 0) shown[0] = frame.render_id else if (frame.render_id != shown[0]) shown[1] = frame.render_id;
        }
        if (shown[1] != 0) break;
        sleepMs(5);
    }
    try testing.expect(shown[1] != 0);
}

test "video scene playback advances frames natively and ends without looping" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    // Without audio, a source with an audio track has no engine and follows the wall clock.
    _ = try f.owner.videoOpen(node, asset, false);
    const value = try playerOf(f, node);
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    try testing.expect(value.video.audio_engine == null and value.video.audioStats() == null);
    try testing.expectEqual(@as(u32, 0), value.video.getState().audio_active);
    const first = value.video.current_image.?.render_id;
    var advanced = false;
    for (0..200) |_| {
        std.Io.sleep(testing.io, .fromMilliseconds(5), .awake) catch {};
        try paint(f);
        if (value.video.current_image.?.render_id != first) {
            advanced = true;
            break;
        }
    }
    try testing.expect(advanced);
    try testing.expect(value.video.state.frame_pts_us > 0);

    try f.owner.videoControl(node, video.Player.seek, .{value.video.info.duration_us - 10_000});
    try paint(f);
    std.Io.sleep(testing.io, .fromMilliseconds(30), .awake) catch {};
    try paint(f);
    const state = try f.owner.videoGetState(node);
    try testing.expect(state.ended);
    try testing.expect(!state.playing);
    try testing.expectEqual(value.video.info.duration_us, state.current_time_us);
}

test "video scene loop restarts playback at the end" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    value.video.failAudio("test");
    try f.owner.videoControl(node, video.Player.setLoop, .{true});
    try f.owner.videoControl(node, video.Player.play, .{});
    try f.owner.videoControl(node, video.Player.seek, .{value.video.info.duration_us - 10_000});
    std.Io.sleep(testing.io, .fromMilliseconds(30), .awake) catch {};
    try paint(f);
    const state = try f.owner.videoGetState(node);
    try testing.expect(state.playing);
    try testing.expect(!state.ended);
    // The loop carries the 20 ms that ran past the end.
    try testing.expect(state.current_time_us >= 15_000 and state.current_time_us < 500_000);
}

// Five loops of state reads at about 120, 30 and 7 fps, and after stalls that pass the end by more
// than the clip, with the wall clock moved back instead of sleeping; one row pauses and resumes at
// every read. The end falls between reads. Each loop carries the time past the end, so none loses it.
test "video player loops keep the clip duration at any tick interval" {
    try video_decoder.requireFfmpeg();
    var detail: [256]u8 = undefined;
    const value = try video.Player.open(testing.allocator, video_only_asset, true, &detail);
    defer value.deinit();
    const total = value.video.info.duration_us;
    try value.setLoop(true);
    try value.play();
    const Row = struct { interval_us: i64, pause: bool = false };
    const rows = [_]Row{
        .{ .interval_us = 8_333 },
        .{ .interval_us = 33_000 },
        .{ .interval_us = 140_000 },
        .{ .interval_us = 2 * total + 70_000 },
        .{ .interval_us = 33_000, .pause = true },
    };
    for (rows) |row| {
        const origin = std.Io.Clock.now(.awake, testing.io).toMicroseconds();
        try value.seek(0);
        var elapsed_us: i64 = 0;
        var state: video.PlayerState = undefined;
        while (elapsed_us < 5 * total) : (elapsed_us += row.interval_us) {
            value.clock_start_us -= row.interval_us;
            if (row.pause) {
                try value.pause();
                try value.play();
            }
            state = value.snapshot();
        }
        // Only the real time spent in seeks is lost; a loop that restarts at 0 loses up to an interval.
        const expected = @mod(elapsed_us + std.Io.Clock.now(.awake, testing.io).toMicroseconds() - origin, total);
        errdefer std.debug.print("interval {d}: expected {d}, read {d}\n", .{ row.interval_us, expected, state.current_time_us });
        try testing.expect(@mod(expected - state.current_time_us, total) < 4_000);
    }
}

const gop_asset = "../core/src/tests/fixtures/video/gop-160x90-24fps-12s.mp4";
const single_frame_asset = "../core/src/tests/fixtures/video/single-frame-10us.mp4";
const oversized_asset = "../core/src/tests/fixtures/video/oversized-6000x5000.mp4";
const late_audio_asset = "../core/src/tests/fixtures/video/late-audio-160x90-0.5s.mp4";
const switch_asset = "../core/src/tests/fixtures/video/resolution-switch-160x90-to-6000x5000.mp4";

fn sleepMs(ms: i64) void {
    std.Io.sleep(testing.io, .fromMilliseconds(ms), .awake) catch {};
}

test "video scene playback keeps its audio queue filled without paints" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    value.video.setAudioOffline(true);
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    // A hidden node or a slow renderer does not paint, yet the queue still fills to capacity.
    var produced: u64 = 0;
    for (0..1000) |_| {
        produced = value.video.getState().audio_produced_frames;
        if (produced >= 20_000) break;
        sleepMs(1);
    }
    try testing.expect(produced >= 20_000);
}

// After one paint, the switch asset's worker decodes the 6000x5000 keyframe at 1 s; a state read
// past the end, or past a loop's wrap, reports that failure instead of dropping it.
test "video scene playback ends, loops and fails without paints" {
    try video_decoder.requireFfmpeg();
    const rows = [_]struct { asset: []const u8, from_end_us: i64, loop: bool, failed: bool }{
        .{ .asset = gop_asset, .from_end_us = 10_000, .loop = false, .failed = false },
        .{ .asset = gop_asset, .from_end_us = 10_000, .loop = true, .failed = false },
        .{ .asset = switch_asset, .from_end_us = 550_000, .loop = false, .failed = true },
        .{ .asset = switch_asset, .from_end_us = 550_000, .loop = true, .failed = true },
    };
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    var ended = false;
    for (rows) |row| {
        // The row after an end plays the ended video again.
        if (!ended) _ = try f.owner.videoOpen(node, row.asset, true);
        ended = !row.loop and !row.failed;
        const value = try playerOf(f, node);
        const total = value.video.info.duration_us;
        try f.owner.videoControl(node, video.Player.setLoop, .{row.loop});
        try f.owner.videoControl(node, video.Player.play, .{});
        try f.owner.videoControl(node, video.Player.seek, .{total - row.from_end_us});
        if (row.failed) try paint(f);
        sleepMs(@divTrunc(row.from_end_us, 1000) + 20);
        const state = try f.owner.videoGetState(node);
        errdefer std.debug.print("{s} loop {}: read {any}\n", .{ row.asset, row.loop, state });
        try testing.expectEqual(.{ ended, row.failed, row.loop and !row.failed }, .{ state.ended, state.failed, state.playing });
        if (ended) try testing.expectEqual(total, state.current_time_us);
        if (state.playing) try testing.expect(state.current_time_us < 500_000);
        if (row.failed) try testing.expect(std.mem.indexOf(u8, value.lastError(), "6000x5000 exceeds the image limits") != null);
    }
}

test "video scene loops a clip shorter than a paint without recursing" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, single_frame_asset, true);
    try f.owner.videoControl(node, video.Player.setLoop, .{true});
    try f.owner.videoControl(node, video.Player.play, .{});
    for (0..5) |_| {
        try paint(f);
        sleepMs(2);
    }
    try testing.expect((try f.owner.videoGetState(node)).playing);
}

test "video rejects sources beyond the image limits" {
    try video_decoder.requireFfmpeg();
    var detail: [256]u8 = undefined;
    try testing.expectError(error.OpenFailed, video.Video.open(testing.allocator, oversized_asset, false, &detail));
    try testing.expect(std.mem.indexOf(u8, std.mem.sliceTo(&detail, 0), "limit") != null);
    // A stream whose first frames fit can switch to a size beyond the limits.
    const value = try video.Video.open(testing.allocator, switch_asset, true, &detail);
    defer value.deinit();
    _ = try value.configureOutput(32, 18, false, null);
    try testing.expect(try value.update(0));
    try testing.expectError(error.DecodeFailed, value.update(1_200_000));
    try testing.expect(std.mem.indexOf(u8, value.lastError(), "6000x5000 exceeds the image limits") != null);
    // Decoding jumps to the large keyframe at 1 s; FFmpeg refuses to allocate it, so no frame
    // beyond the first decodes.
    try testing.expectEqual(@as(u64, 1), value.decodedFrames());
}

// FFmpeg logs from the decode worker and the audio thread; on a terminal app, stderr is the
// screen the renderer draws.
test "video decoding of a damaged file writes nothing to stderr" {
    try video_decoder.requireFfmpeg();
    if (comptime @import("builtin").os.tag == .windows) return error.SkipZigTest;
    try decodeDamagedWithStderrCaptured();
}

fn decodeDamagedWithStderrCaptured() !void {
    const bytes = try std.Io.Dir.cwd().readFileAlloc(testing.io, asset, testing.allocator, .limited(1 << 20));
    defer testing.allocator.free(bytes);
    var position: usize = 8000;
    while (position < bytes.len) : (position += 60) bytes[position] ^= 0x5a;
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.writeFile(testing.io, .{ .sub_path = "damaged.mp4", .data = bytes });
    const path = try tmp.dir.realPathFileAlloc(testing.io, "damaged.mp4", testing.allocator);
    defer testing.allocator.free(path);

    var pipe: [2]std.c.fd_t = undefined;
    try testing.expectEqual(@as(c_int, 0), std.c.pipe(&pipe));
    defer _ = std.c.close(pipe[0]);
    const saved = std.c.dup(2);
    try testing.expect(saved >= 0);
    try testing.expect(std.c.dup2(pipe[1], 2) >= 0);
    _ = std.c.close(pipe[1]);
    var failures: u32 = 0;
    {
        defer {
            _ = std.c.dup2(saved, 2);
            _ = std.c.close(saved);
        }
        var detail: [256]u8 = undefined;
        const value = try video.Video.open(testing.allocator, path, true, &detail);
        defer value.deinit();
        _ = try value.configureOutput(32, 18, false, null);
        var target: i64 = 0;
        while (target < 2_000_000) : (target += frame_us) {
            _ = value.update(target) catch {
                failures += 1;
            };
        }
        var samples: [4096 * 2]f32 = undefined;
        while (true) {
            const frames = value.readAudio(&samples, 4096) catch {
                failures += 1;
                break;
            };
            if (frames == 0) break;
        }
    }
    var buffer: [256]u8 = undefined;
    const count = std.c.read(pipe[0], &buffer, buffer.len);
    try testing.expect(failures > 0);
    if (count > 0) std.debug.print("stderr: {s}\n", .{buffer[0..@intCast(count)]});
    try testing.expectEqual(@as(isize, 0), count);
}

test "video rejects sync offsets that would overflow the media clock" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, gop_asset, true);
    const value = try playerOf(f, node);
    value.video.failAudio("test");
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    for ([_]i64{ std.math.minInt(i64), std.math.maxInt(i64) }) |offset| {
        try testing.expectError(error.InvalidArgument, f.owner.videoControl(node, video.Player.setAvSyncOffset, .{offset}));
        for (0..10) |_| {
            sleepMs(2);
            try paint(f);
        }
    }
    try f.owner.videoControl(node, video.Player.setAvSyncOffset, .{-video.max_av_sync_offset_us});
    try f.owner.videoControl(node, video.Player.setAvSyncOffset, .{video.max_av_sync_offset_us});
}

test "video playback recovers from a failure on play and seek" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, gop_asset, true);
    const value = try playerOf(f, node);
    try paint(f);
    value.fail();
    try testing.expect((try f.owner.videoGetState(node)).failed);
    try f.owner.videoControl(node, video.Player.play, .{});
    var state = try f.owner.videoGetState(node);
    try testing.expect(!state.failed);
    try testing.expect(state.playing);
    value.fail();
    try f.owner.videoControl(node, video.Player.seek, .{1_000_000});
    state = try f.owner.videoGetState(node);
    try testing.expect(!state.failed);
    try testing.expectEqual(@as(i64, 1_000_000), state.current_time_us);
}

test "video playback failure keeps the position for the retry" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, gop_asset, true);
    const value = try playerOf(f, node);
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    sleepMs(200);
    const before = (try f.owner.videoGetState(node)).current_time_us;
    try testing.expect(before >= 150_000);
    value.fail();
    const failed = try f.owner.videoGetState(node);
    try testing.expect(failed.failed);
    try testing.expect(failed.current_time_us >= before);
    try f.owner.videoControl(node, video.Player.play, .{});
    try testing.expect((try f.owner.videoGetState(node)).current_time_us >= before);
}

test "video settings apply while playback is failed" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, gop_asset, true);
    const value = try playerOf(f, node);
    try paint(f);
    value.fail();
    try f.owner.videoControl(node, video.Player.setMuted, .{true});
    try f.owner.videoControl(node, video.Player.setLoop, .{true});
    try f.owner.videoControl(node, video.Player.setVolume, .{0.5});
    try f.owner.videoControl(node, video.Player.setMaxFps, .{24});
    try f.owner.videoControl(node, video.Player.setAvSyncOffset, .{10_000});
    try f.owner.videoControl(node, video.Player.pause, .{});
    try testing.expect(value.loop);
    try testing.expect((try f.owner.videoGetState(node)).failed);
}

test "video decode failures during playback fail the player" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, gop_asset, true);
    const value = try playerOf(f, node);
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    // Stands in for the worker reporting a failed decode of the next frame.
    try value.video.drainPreparation();
    value.video.worker_mutex.lockUncancelable(testing.io);
    value.video.worker_result = .{ .failed = error.DecodeFailed };
    value.video.worker_mutex.unlock(testing.io);
    try paint(f);
    const state = try f.owner.videoGetState(node);
    try testing.expect(state.failed);
    try testing.expect(!state.playing);
}

test "video paused seek decodes its frame before the next paint" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, gop_asset, true);
    const value = try playerOf(f, node);
    try paint(f);
    try f.owner.videoControl(node, video.Player.seek, .{2_000_000});
    // Decode failures surface from the seek call itself rather than a later paint.
    try testing.expectEqual(@as(i64, 2_000_000), value.video.state.frame_pts_us);
}

fn openGop() !*video.Video {
    try video_decoder.requireFfmpeg();
    var detail: [256]u8 = undefined;
    const value = try video.Video.open(testing.allocator, gop_asset, true, &detail);
    errdefer value.deinit();
    _ = try value.configureOutput(32, 18, false, null);
    return value;
}

test "video decoding jumps to a keyframe ahead instead of decoding the gap" {
    const value = try openGop();
    defer value.deinit();
    try testing.expect(try value.update(0));
    const before = value.decodedFrames();
    // The fixture has keyframes at 0 s and 6 s; reaching 7 s needs about 24 frames from 6 s, not 168 from 0 s.
    try testing.expect(try value.update(7_000_000));
    try testing.expect(value.decodedFrames() - before <= 30);
    try testing.expect(value.state.frame_pts_us <= 7_000_000 and value.state.frame_pts_us > 7_000_000 - frame_us);
    // B-frames put the 6 s keyframe's index entry before 5.95 s; its frame still comes after.
    try value.seek(0);
    try testing.expect(try value.update(0));
    try testing.expect(try value.update(5_950_000));
    try testing.expect(value.state.frame_pts_us <= 5_950_000 and value.state.frame_pts_us > 5_950_000 - frame_us);
}

// The worker and the audio thread allocate through the Context allocator, whose test build
// checks for leaks. Destroying a node stops a long decode; destroying the Context stops a
// playing video's audio thread.
test "video scene teardown during a decode and during audio leaks nothing" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const decoding = try videoNode(f);
    _ = try f.owner.videoOpen(decoding, gop_asset, true);
    const gop = (try playerOf(f, decoding)).video;
    _ = try gop.configureOutput(32, 18, false, null);
    try testing.expect(try gop.update(0));
    const before = gop.decodedFrames();
    try testing.expect(try gop.prepare(5_900_000));
    while (gop.decodedFrames() == before) std.atomic.spinLoopHint();
    try f.owner.sceneDestroyNode(decoding);

    const node = try f.owner.sceneCreateNode(f.id, c.OT_SCENE_VIDEO, 3);
    try f.owner.sceneMoveNode(node, f.root, 0);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    value.video.setAudioOffline(true);
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    try prebuffer(value.video);
}

test "video seek and teardown cancel a long decode" {
    const value = try openGop();
    defer value.deinit();
    try testing.expect(try value.update(0));
    const before = value.decodedFrames();
    // No keyframe lies between 0 s and 5.9 s, so production decodes about 141 frames.
    try testing.expect(try value.prepare(5_900_000));
    while (value.decodedFrames() == before) std.atomic.spinLoopHint();
    try value.seek(0);
    try testing.expect(value.decodedFrames() - before < 100);
    try testing.expect(try value.update(0));
    try testing.expectEqual(@as(i64, 0), value.state.frame_pts_us);
    // A new output size stops the decode first: the worker must not convert a frame while the
    // shim replaces its scaler and buffer.
    const resized = value.decodedFrames();
    try testing.expect(try value.prepare(5_900_000));
    while (value.decodedFrames() == resized) std.atomic.spinLoopHint();
    _ = try value.configureOutput(16, 9, false, null);
    const stopped = value.decodedFrames();
    sleepMs(20);
    try testing.expectEqual(stopped, value.decodedFrames());
    try testing.expect(stopped - resized < 100);
}

test "video paused output reconfiguration rescales the shown frame without decoding" {
    const value = try openGop();
    defer value.deinit();
    try testing.expect(try value.update(5_500_000));
    const pts = value.state.frame_pts_us;
    const before = value.decodedFrames();
    _ = try value.configureOutput(40, 20, true, null);
    try testing.expect(try value.update(5_500_000));
    // At most the lookahead frame that tells the shown frame is still current.
    try testing.expect(value.decodedFrames() - before <= 1);
    try testing.expectEqual(pts, value.state.frame_pts_us);
    try testing.expectEqual(@as(u32, 40), value.current_image.?.width());
}

test "video presents frames early by the measured output latency" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(try value.update(0));
    try testing.expect(try value.prepare(frame_us * 2));
    try value.drainPreparation();
    const prepared_pts = value.state.prepared_pts_us;
    const presented = value.state.frame_serial;
    // Renderer frames take 30 ms from start until their output is written.
    value.observeOutput(1, 30_000);
    value.observeOutput(1, 90_000);
    try value.schedule(prepared_pts - 30_001, frame_us);
    try testing.expectEqual(presented, value.state.frame_serial);
    try value.schedule(prepared_pts - 30_000, frame_us);
    try testing.expectEqual(prepared_pts, value.state.frame_pts_us);
    try testing.expect(value.state.sync_lead_us >= 30_000);
}

test "video A/V sync offset shifts frame selection and presentation" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try value.setAvSyncOffset(100_000);
    // A positive offset shows frames earlier: the frame for 100 ms is selected at 0.
    try testing.expect(try value.update(0));
    try testing.expect(value.state.frame_pts_us >= 100_000 - frame_us and value.state.frame_pts_us <= 100_000);
    try testing.expect(try value.prepare(500_000));
    try value.drainPreparation();
    const prepared_pts = value.state.prepared_pts_us;
    try value.schedule(prepared_pts - 100_001, frame_us);
    try testing.expect(value.state.frame_pts_us != prepared_pts);
    try value.schedule(prepared_pts - 100_000, frame_us);
    try testing.expectEqual(prepared_pts, value.state.frame_pts_us);
    try testing.expectError(error.InvalidArgument, value.setAvSyncOffset(video.max_av_sync_offset_us + 1));
}

test "video consecutive preparation steps one source frame at a time" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(true);
    defer value.deinit();
    try testing.expect(try value.update(0));
    var previous = value.state.frame_pts_us;
    for (0..6) |_| {
        try testing.expect(try value.prepareNext(frame_us));
        try value.drainPreparation();
        const next = value.state.prepared_pts_us;
        try testing.expect(next - previous >= frame_us - 1 and next - previous <= frame_us + 1);
        try value.schedule(next, frame_us);
        try testing.expectEqual(next, value.state.frame_pts_us);
        previous = next;
    }
}

test "video audio underrun holds the clock and recovers" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    value.play();
    try prebuffer(value);
    try mix(value, 4800);
    // Pull far more than is queued: the clock stops at the queued audio.
    try mix(value, 48_000);
    var state = value.getState();
    try testing.expect(state.audio_underruns > 0);
    const held = state.current_time_us;
    try testing.expect(held < 1_000_000);
    // The audio thread refills, and playback resumes from the held position.
    try prebuffer(value);
    try mix(value, 4800);
    state = value.getState();
    try testing.expect(state.current_time_us > held);
    try testing.expect(state.current_time_us <= held + 100_000);
}

test "video pause keeps the queued audio and the clock" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    value.play();
    try prebuffer(value);
    try mix(value, 4800);
    value.pause();
    value.syncAudio();
    const paused = value.getState();
    std.Io.sleep(testing.io, .fromMilliseconds(20), .awake) catch {};
    try mix(value, 4800);
    const later = value.getState();
    try testing.expectEqual(paused.audio_queued_frames, later.audio_queued_frames);
    try testing.expectEqual(paused.audio_consumed_frames, later.audio_consumed_frames);
    try testing.expectEqual(@as(u32, 0), later.playing);
}

test "video audio drains at the end of the stream" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    try value.seek(1_800_000);
    value.play();
    var state = value.getState();
    for (0..2000) |_| {
        try mix(value, 960);
        state = value.getState();
        if (state.audio_ended != 0 and state.audio_queued_frames == 0) break;
        std.Io.sleep(testing.io, .fromMilliseconds(1), .awake) catch {};
    }
    try testing.expectEqual(@as(u32, 1), state.audio_ended);
    try testing.expectEqual(@as(u32, 0), state.audio_queued_frames);
    // About 200 ms of PCM remained after the seek, and all of it played.
    try testing.expect(state.audio_consumed_frames >= 9_000 and state.audio_consumed_frames <= 10_500);
    try testing.expectEqual(state.audio_produced_frames, state.audio_consumed_frames);
}

// Decodes the track of path, from target_us or the start, into output and returns its frame count.
fn decodeAudioFrom(path: []const u8, target_us: ?i64, output: []f32) !usize {
    var detail: [256]u8 = undefined;
    const value = try video.Video.open(testing.allocator, path, true, &detail);
    defer value.deinit();
    if (target_us) |target| try value.seek(target);
    var total: usize = 0;
    while (true) {
        const capacity: u32 = @intCast(@min(4096, output.len / 2 - total));
        const decoded = try value.readAudio(output[total * 2 ..], capacity);
        if (decoded == 0) return total;
        total += decoded;
    }
}

test "video audio after a first seek starts at the target sample" {
    try video_decoder.requireFfmpeg();
    const reference = try testing.allocator.alloc(f32, 100_000 * 2);
    defer testing.allocator.free(reference);
    const sought = try testing.allocator.alloc(f32, 100_000 * 2);
    defer testing.allocator.free(sought);
    // The sought PCM continues the full decode, also within an AAC frame of the start.
    for ([_][]const u8{ asset, late_audio_asset }) |path| {
        const total = try decodeAudioFrom(path, null, reference);
        for ([_]i64{ 1_800_000, 1_000_000, 500_000, 250_000, 10_000, 1_000, 0 }) |target_us| {
            const start: usize = @intCast(@divExact(target_us * 48, 1000));
            const frames = try decodeAudioFrom(path, target_us, sought);
            try testing.expectEqual(total - start, frames);
            for (0..frames) |frame| {
                try testing.expectApproxEqAbs(reference[(start + frame) * 2], sought[frame * 2], 0.001);
            }
        }
    }
    // A track that starts after the video plays silence until its first sample, so the sine
    // that starts at 0.5 s stays at 0.5 s. A seek decodes as on a freshly opened video after
    // the whole track or 2048 frames at 1 s, also when it lands on the first packet.
    var detail: [256]u8 = undefined;
    for ([_][]const u8{ asset, late_audio_asset }) |path| {
        for ([_]i64{ 0, 250_000, 1_000_000 }) |target_us| {
            const fresh = try video.Video.open(testing.allocator, path, true, &detail);
            defer fresh.deinit();
            if (target_us > 0 or path.ptr == asset.ptr) try fresh.seek(target_us);
            const fresh_frames = try readAllAudio(fresh, reference);
            if (path.ptr == late_audio_asset.ptr and target_us < 500_000) {
                const first = for (reference[0 .. fresh_frames * 2], 0..) |sample, index| {
                    if (@abs(sample) > 0.05) break index / 2;
                } else fresh_frames;
                const expected: usize = @intCast(@divExact((500_000 - target_us) * 48, 1000));
                try testing.expect(first >= expected and first < expected + 100);
            }
            for ([_]?u32{ null, 2048 }) |earlier_frames| {
                const reused = try video.Video.open(testing.allocator, path, true, &detail);
                defer reused.deinit();
                if (earlier_frames) |count| {
                    try reused.seek(1_000_000);
                    _ = try reused.readAudio(sought, count);
                } else _ = try readAllAudio(reused, sought);
                try reused.seek(target_us);
                const frames = try readAllAudio(reused, sought);
                errdefer std.debug.print("{s} seek {d} after {?d} frames\n", .{ path, target_us, earlier_frames });
                try testing.expectEqualSlices(f32, reference[0 .. fresh_frames * 2], sought[0 .. frames * 2]);
            }
        }
    }
}

fn readAllAudio(value: *video.Video, output: []f32) !usize {
    var frames: usize = 0;
    while (true) {
        const decoded = try value.readAudio(output[frames * 2 ..], @intCast(@min(4096, output.len / 2 - frames)));
        if (decoded == 0) return frames;
        frames += decoded;
    }
}

test "video output reconfiguration keeps the queued audio" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    value.play();
    try prebuffer(value);
    try mix(value, 4800);
    const before = value.getState();
    _ = try value.configureOutput(40, 20, false, null);
    const after = value.getState();
    try testing.expectEqual(before.audio_consumed_frames, after.audio_consumed_frames);
    try testing.expect(after.audio_queued_frames >= before.audio_queued_frames);
    try testing.expectEqual(before.current_time_us, after.current_time_us);
}

test "video volume scales the mixed audio" {
    try video_decoder.requireFfmpeg();
    const value = try openAsset(false);
    defer value.deinit();
    value.setAudioOffline(true);
    value.play();
    try prebuffer(value);
    var output: [9600]f32 = undefined;
    try testing.expectEqual(audio.Status.ok, value.mixOffline(&output, 4800));
    var full: f32 = 0;
    for (output) |sample| full = @max(full, @abs(sample));
    try value.setVolume(0.25);
    value.syncAudio();
    try testing.expectEqual(audio.Status.ok, value.mixOffline(&output, 4800));
    var quiet: f32 = 0;
    for (output) |sample| quiet = @max(quiet, @abs(sample));
    try testing.expect(full > 0.05);
    try testing.expectApproxEqRel(full * 0.25, quiet, 0.05);
}

test "video scene audio failure continues playback silently from the audio position" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    value.video.setAudioOffline(true);
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    try prebuffer(value.video);
    try mix(value.video, 12_000);
    try testing.expectEqual(@as(i64, 250_000), (try f.owner.videoGetState(node)).current_time_us);
    value.video.failAudio("audio decode failed");
    const state = try f.owner.videoGetState(node);
    try testing.expect(state.playing);
    try testing.expect(!state.failed);
    try testing.expect(!state.audio);
    // The wall clock takes over where the audio stopped instead of jumping to wall time since play.
    try testing.expect(state.current_time_us >= 250_000 and state.current_time_us < 350_000);
    try testing.expectEqualStrings("audio decode failed", try f.owner.videoGetError(node));
    try paint(f);
    try testing.expect(!(try f.owner.videoGetState(node)).failed);
}

// The only state read comes 30 ms after the audio drained: playback then ends, or loops to the
// time since the drain. The second pass seeks while playing after that loop.
test "video scene playback ends or loops after the audio drains without paints" {
    try video_decoder.requireFfmpeg();
    for ([_]bool{ false, true }) |loop| {
        const f = try Fixture.init(testing.allocator, 8, 4, .{});
        defer f.deinit();
        const node = try videoNode(f);
        _ = try f.owner.videoOpen(node, asset, true);
        const value = try playerOf(f, node);
        value.video.setAudioOffline(true);
        try f.owner.videoControl(node, video.Player.setLoop, .{loop});
        for (0..@as(usize, if (loop) 2 else 1)) |pass| {
            try f.owner.videoControl(node, video.Player.seek, .{value.video.info.duration_us - 200_000});
            if (pass == 0) try f.owner.videoControl(node, video.Player.play, .{});
            // Keep pulling like a device until the audio thread publishes the drain.
            var output: [9600 * 2]f32 = undefined;
            const mixed_at = std.Io.Clock.now(.awake, testing.io).toMicroseconds();
            for (0..3000) |_| {
                if (value.video.audioStats().?.state == audio.StreamState.ended) break;
                value.video.engine_lock.lockUncancelable(testing.io);
                const mixed = audio.mixToBuffer(value.video.audio_engine.?, &output, output.len / 2, 2);
                value.video.engine_lock.unlock(testing.io);
                try testing.expectEqual(audio.Status.ok, mixed);
                sleepMs(1);
            } else return error.AudioDrainTimeout;
            sleepMs(30);
            // A later publish of the drained stream keeps the drain time.
            try value.video.setVolume(0.5);
            value.video.syncAudio();
            const state = try f.owner.videoGetState(node);
            try testing.expectEqual(!loop, state.ended);
            try testing.expectEqual(loop, state.playing);
            // The drain came after the mix began, so the carried time is at most the time since then.
            const since_mix = std.Io.Clock.now(.awake, testing.io).toMicroseconds() - mixed_at;
            if (loop) try testing.expect(state.current_time_us >= 25_000 and state.current_time_us <= since_mix);
        }
    }
}

test "video scene seek while playing continues from the target" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, gop_asset, true);
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    try f.owner.videoControl(node, video.Player.seek, .{8_000_000});
    try paint(f);
    const value = try playerOf(f, node);
    const state = try f.owner.videoGetState(node);
    try testing.expect(state.playing);
    try testing.expect(state.current_time_us >= 8_000_000 and state.current_time_us < 8_500_000);
    try testing.expect(value.video.state.frame_pts_us >= 8_000_000 - frame_us and value.video.state.frame_pts_us < 8_500_000);
}

test "video scene max fps accepts 1 to 120 and defaults to 30" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    try testing.expectEqual(@as(u32, 30), value.max_fps);
    try f.owner.videoControl(node, video.Player.setMaxFps, .{12});
    try testing.expectEqual(@as(u32, 12), value.max_fps);
    try testing.expectError(error.InvalidArgument, f.owner.videoControl(node, video.Player.setMaxFps, .{0}));
    try testing.expectError(error.InvalidArgument, f.owner.videoControl(node, video.Player.setMaxFps, .{121}));
    try testing.expectEqual(@as(u32, 12), value.max_fps);
}

test "video scene open failures keep their detail" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    const node = try videoNode(f);
    try testing.expectError(error.OpenFailed, f.owner.videoOpen(node, missing, true));
    try testing.expect((try f.owner.videoGetError(node)).len > 0);
    try testing.expectError(error.NoPlayer, f.owner.videoControl(node, video.Player.play, .{}));
    const box = try f.owner.sceneCreateNode(f.id, c.OT_SCENE_BOX, 3);
    try testing.expectError(error.WrongKind, f.owner.videoOpen(box, asset, true));
    // Closing clears the failure.
    _ = try f.owner.videoOpen(node, "", true);
    try testing.expectEqual(@as(usize, 0), (try f.owner.videoGetError(node)).len);
}

test "video quality steps down under sustained overload and recovers with backoff" {
    var quality: video.Quality = .{};
    // Frames within budget never degrade.
    for (0..200) |_| quality.sample(frame_us * 3 / 4, frame_us);
    try testing.expectEqual(@as(u8, 0), quality.tier);
    // Isolated slow frames are absorbed.
    for (0..50) |index| quality.sample(if (index % 3 == 0) frame_us * 2 else frame_us / 4, frame_us);
    try testing.expectEqual(@as(u8, 0), quality.tier);

    // Sustained overload steps down one tier at a time, holding each through a cooldown.
    var samples: usize = 0;
    while (quality.tier == 0) : (samples += 1) quality.sample(frame_us * 3 / 2, frame_us);
    try testing.expectEqual(@as(usize, 8), samples);
    samples = 0;
    while (quality.tier == 1) : (samples += 1) quality.sample(frame_us * 3 / 2, frame_us);
    try testing.expect(samples > 30);
    // A frame that takes many intervals weighs as many slow frames.
    samples = 0;
    while (quality.tier == 2) : (samples += 1) quality.sample(frame_us * 10, frame_us);
    try testing.expect(samples <= 5);
    for (0..1000) |_| quality.sample(frame_us * 10, frame_us);
    try testing.expectEqual(@as(u8, video.quality_scales.len - 1), quality.tier);

    // Headroom steps back up after a long run of cheap frames.
    samples = 0;
    while (quality.tier == video.quality_scales.len - 1) : (samples += 1) quality.sample(frame_us / 4, frame_us);
    try testing.expectEqual(@as(usize, 120), samples);
    // Overload right after stepping up steps down again and doubles the run to recover.
    while (quality.tier == video.quality_scales.len - 2) quality.sample(frame_us * 3 / 2, frame_us);
    samples = 0;
    while (quality.tier == video.quality_scales.len - 1) : (samples += 1) quality.sample(frame_us / 4, frame_us);
    try testing.expectEqual(@as(usize, 240), samples);
    // Once a step up holds, recovery is quick again.
    for (0..240) |_| quality.sample(frame_us * 3 / 4, frame_us);
    samples = 0;
    while (quality.tier == video.quality_scales.len - 2) : (samples += 1) quality.sample(frame_us / 4, frame_us);
    try testing.expectEqual(@as(usize, 120), samples);
    for (0..10_000) |_| quality.sample(frame_us / 4, frame_us);
    try testing.expectEqual(@as(u8, 0), quality.tier);
}

// Each iteration publishes a new frame and completes a renderer frame with the given cost.
fn paintWithFrameCost(f: Fixture, node: context.Handle, index: usize, cost_us: u32) !void {
    try f.owner.videoControl(node, video.Player.seek, .{@as(i64, @intCast(index % 40)) * frame_us});
    try paint(f);
    f.cli.renderStats.frameCount += 1;
    f.cli.lastFrameCostUs = cost_us;
}

test "video scene decodes Kitty output smaller while frames overrun and recovers" {
    try video_decoder.requireFfmpeg();
    const f = try Fixture.init(testing.allocator, 8, 4, .{});
    defer f.deinit();
    f.cli.terminal.image_protocol = .kitty;
    const node = try videoNode(f);
    try f.owner.sceneSetVideo(node, .fill, null);
    _ = try f.owner.videoOpen(node, asset, true);
    const value = try playerOf(f, node);
    value.video.failAudio("test");
    try f.owner.videoControl(node, video.Player.play, .{});
    try paint(f);
    try testing.expectEqual(@as(u32, 16), value.video.current_image.?.width());

    // A slow terminal: every frame takes several frame intervals to write.
    var index: usize = 0;
    while (index < 100 and (try f.owner.videoGetState(node)).quality_tier < 2) : (index += 1) {
        try paintWithFrameCost(f, node, index, frame_us * 4);
    }
    try testing.expectEqual(@as(u32, 2), (try f.owner.videoGetState(node)).quality_tier);
    try paint(f);
    try testing.expectEqual(@as(u32, 8), value.video.current_image.?.width());
    try testing.expectEqual(@as(u32, 8), value.video.current_image.?.height());

    // The terminal keeps up again: quality returns to the full decode size.
    index = 0;
    while (index < 1000 and (try f.owner.videoGetState(node)).quality_tier > 0) : (index += 1) {
        try paintWithFrameCost(f, node, index, frame_us / 4);
    }
    try testing.expectEqual(@as(u32, 0), (try f.owner.videoGetState(node)).quality_tier);
    try paint(f);
    try testing.expectEqual(@as(u32, 16), value.video.current_image.?.width());

    // Cheap frames that left an image upload waiting count as overruns.
    const Committed = std.meta.Child(@TypeOf(f.cli.currentImages.items));
    try f.cli.currentImages.append(f.cli.allocator, std.mem.zeroInit(Committed, .{ .placement_id = 9, .protocol = .kitty }));
    index = 0;
    while (index < 100 and (try f.owner.videoGetState(node)).quality_tier == 0) : (index += 1) {
        try paintWithFrameCost(f, node, index, frame_us / 4);
    }
    try testing.expectEqual(@as(u32, 1), (try f.owner.videoGetState(node)).quality_tier);
    f.cli.currentImages.clearRetainingCapacity();

    // Other protocols draw at the placement's pixel size, so they keep the full size.
    f.cli.terminal.image_protocol = .blocks;
    for (0..20) |step| try paintWithFrameCost(f, node, step, frame_us * 4);
    try testing.expectEqual(@as(u32, 0), (try f.owner.videoGetState(node)).quality_tier);
}

test "video decoder registration validates vtables, checks decoder bounds, and preserves open players" {
    const prev = video.activeDecoder();
    defer video.registerDecoder(if (prev) |*p| p else null) catch {};
    try video.registerDecoder(null);

    // Unregistered opens fail with the unavailable detail.
    var detail: [256]u8 = @splat(0);
    try testing.expectError(error.OpenFailed, video.Video.open(testing.allocator, asset, true, &detail));
    try testing.expectEqualStrings(video.unavailable_error, std.mem.sliceTo(&detail, 0));

    // Invalid paths and missing libraries fail without registering.
    try testing.expectError(error.InvalidArgument, video.loadDecoder(""));
    try testing.expectError(error.InvalidArgument, video.loadDecoder("a\x00b"));
    try testing.expectError(error.LoadFailed, video.loadDecoder("/nonexistent/libopentui-video.so"));

    // Unaligned (including 4-byte offset on 64-bit), short, wrong-version, and wrong-size headers are rejected.
    var unaligned: [128]u8 align(8) = @splat(0);
    for ([_]usize{ 1, 4 }) |offset| {
        try testing.expectError(error.InvalidArgument, video.registerDecoder(@ptrCast(&unaligned[offset])));
    }
    // Sizes < 8 must report InvalidArgument even when the trailing word is a wrong version (proves words[1] is unread).
    for ([_]u32{ 0, 4, 8, @sizeOf(video.DecoderVTable) - 8, @sizeOf(video.DecoderVTable) + 8 }) |size| {
        const ver: u32 = if (size < 8) 99 else video.decoder_abi_version;
        var hdr: [2]u32 align(@alignOf(video.DecoderVTable)) = .{ size, ver };
        try testing.expectError(error.InvalidArgument, video.registerDecoder(@ptrCast(&hdr)));
    }
    for ([_]u32{ 0, video.decoder_abi_version + 1, 99 }) |ver| {
        var hdr: [2]u32 align(@alignOf(video.DecoderVTable)) = .{ @sizeOf(video.DecoderVTable), ver };
        try testing.expectError(error.UnsupportedVersion, video.registerDecoder(@ptrCast(&hdr)));
    }

    // Minimal fake non-FFmpeg decoder (zero FFmpeg) proving the seam and bounds checks.
    const Fake = struct {
        var mode: u8 = 0;
        var opens: usize = 0;
        var closes: usize = 0;
        var last_crop: image.Region = .{ .width = 0, .height = 0 };
        var pixels: [16 * 4]u8 = @splat(0x7f);
        var serial: u64 = 1;
        var dummy: u8 = 0;

        fn open(_: [*:0]const u8, _: *const video.OtvLimits, out_dec: *?*video.Decoder, out_info: *video.Info, _: [*]u8, _: u32) callconv(.c) i32 {
            opens += 1;
            out_dec.* = @ptrCast(&dummy);
            out_info.* = .{
                .duration_us = 1_000_000,
                .width = if (mode == 1) 0 else 4,
                .height = if (mode == 5) 0 else 4,
                .fps_num = if (mode == 11) 1 else 24,
                .fps_den = if (mode == 11) std.math.maxInt(u32) else 1,
                .has_audio = if (mode == 11) 0 else 1,
                .audio_sample_rate = if (mode == 2) 44_100 else video.audio_sample_rate,
                .audio_channels = if (mode == 6) 1 else 2,
                .reserved = if (mode == 7) 1 else 0,
            };
            return if (mode == 8) -1 else 0;
        }
        fn close(dec: *?*video.Decoder) callconv(.c) void {
            if (dec.* != null) {
                closes += 1;
                dec.* = null;
            }
        }
        fn seek(_: *video.Decoder, _: i64, _: i64) callconv(.c) i32 {
            return 0;
        }
        fn setOutputSize(_: *video.Decoder, _: u32, _: u32, _: u32, crop: ?*const image.Region) callconv(.c) i32 {
            last_crop = if (crop) |r| r.* else .{ .width = 0, .height = 0 };
            return 0;
        }
        fn decodeFrame(_: *video.Decoder, pts: i64, out_rgba: *?[*]const u8, w: *u32, h: *u32, s: *u32, p: *i64, ser: *u64) callconv(.c) i32 {
            out_rgba.* = &pixels;
            w.* = if (mode == 9) 0 else 4;
            h.* = 4;
            s.* = if (mode == 3) 8 else if (mode == 10) std.math.maxInt(u32) else 16;
            p.* = pts;
            ser.* = serial;
            serial += 1;
            return 0;
        }
        fn readAudio(_: *video.Decoder, _: ?[*]f32, cap: u32, out_frames: *u32) callconv(.c) i32 {
            out_frames.* = if (mode == 4) cap + 1 else 0;
            return 0;
        }
        fn lastError(_: *const video.Decoder) callconv(.c) ?[*:0]const u8 {
            return null;
        }
        fn streamError(_: *const video.Decoder, _: u32) callconv(.c) ?[*:0]const u8 {
            return null;
        }
        fn decodedFrames(_: *const video.Decoder) callconv(.c) u64 {
            return serial - 1;
        }
        fn cancel(_: *video.Decoder, _: u32) callconv(.c) void {}
    };

    const valid: video.DecoderVTable = .{
        .open = Fake.open,
        .close = Fake.close,
        .seek = Fake.seek,
        .set_output_size = Fake.setOutputSize,
        .decode_frame = Fake.decodeFrame,
        .read_audio = Fake.readAudio,
        .last_error = Fake.lastError,
        .stream_error = Fake.streamError,
        .decoded_frames = Fake.decodedFrames,
        .cancel = Fake.cancel,
    };

    try video.registerDecoder(&valid);

    // Every single NULL callback slot is rejected while leaving the active decoder installed.
    var slot: usize = 8;
    while (slot < @sizeOf(video.DecoderVTable)) : (slot += @sizeOf(usize)) {
        var copy: video.DecoderVTable = valid;
        @memset(std.mem.asBytes(&copy)[slot .. slot + @sizeOf(usize)], 0);
        try testing.expectError(error.InvalidArgument, video.registerDecoder(&copy));
        try testing.expect(video.activeDecoder() != null);
    }

    // Invalid metadata and nonzero open returning a non-null decoder are rejected and closed cleanly.
    for ([_]u8{ 1, 2, 5, 6, 7, 8 }) |bad_mode| {
        Fake.mode = bad_mode;
        try testing.expectError(error.OpenFailed, video.Video.open(testing.allocator, "fake://bad", true, &detail));
    }

    // Valid fake decoder opens, decodes a frame, passes crop by pointer, rejects bad stride/audio count,
    // and continues cleanly after the global decoder is cleared.
    Fake.mode = 0;
    const player = try video.Video.open(testing.allocator, "fake://ok", true, &detail);
    try video.registerDecoder(null);
    try testing.expectError(error.OpenFailed, video.Video.open(testing.allocator, "fake://after-clear", true, &detail));
    try testing.expect(try player.configureOutput(4, 4, false, .{ .left = 1, .top = 2, .width = 2, .height = 2 }));
    try testing.expectEqual(@as(u32, 1), Fake.last_crop.left);
    try testing.expectEqual(@as(u32, 2), Fake.last_crop.top);
    try testing.expect(try player.update(0));
    try testing.expectEqual(@as(u32, 1), player.getState().has_frame);
    for ([_]u8{ 3, 9, 10 }) |bad_frame| {
        Fake.mode = bad_frame;
        try player.seek(100_000);
        try testing.expectError(error.DecodeFailed, player.update(100_000));
        try testing.expectEqualStrings("", player.lastError());
    }
    Fake.mode = 4;
    var pcm: [8]f32 = @splat(0);
    try testing.expectError(error.DecodeFailed, player.readAudio(&pcm, 4));
    player.deinit();

    // Tiny fps_num / fps_den clamps Player.intervalUs to u32 without float-to-int overflow.
    try video.registerDecoder(&valid);
    Fake.mode = 11;
    const slow = try video.Player.open(testing.allocator, "fake://slow", false, &detail);
    defer slow.deinit();
    try slow.play();
    slow.cost_frame = 0;
    slow.observeFrameCost(1, 1_000);
    try testing.expectEqual(Fake.opens, Fake.closes + 1);
}
