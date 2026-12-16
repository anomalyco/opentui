const std = @import("std");
const builtin = @import("builtin");
const testing = std.testing;
const context = @import("../context.zig");
const session = @import("../session.zig");
const renderer = @import("../renderer.zig");
const ansi = @import("../ansi.zig");
const image = @import("../image.zig");
const scene = @import("../scene.zig");
const yoga = @import("../yoga.zig");
const vt_decode = @import("vt-decode.zig");

const transport: session.Options = .{
    .chunk_size = 4096,
    .chunk_count = 3,
    .span_capacity = 3,
    .control_capacity = 4096,
};
pub const environment = std.process.Environ.Map.init(testing.allocator);
const scene_options: scene.FrameOptions = .{
    .background = .{ 0, 0, 0, 255 },
    .use_mouse = true,
    .excluded_hit_num = 0,
    .max_layout_rounds = 8,
    .max_host_requests = 64,
};

pub const Fixture = struct {
    owner: *context.Context,
    id: context.Handle,
    value: *session.Session,
    cli: *renderer.CliRenderer,

    const Snapshot = struct {
        terminal: @FieldType(renderer.CliRenderer, "terminal"),
        lifecycle: @FieldType(session.Session, "lifecycle"),
        stats: @import("../native-span-feed.zig").Stats,
        pending: ?session.OutputTicket,
        frame_end: ?u64,
    };

    pub fn snapshot(self: Fixture) Snapshot {
        return .{
            .terminal = self.cli.terminal,
            .lifecycle = self.value.lifecycle,
            .stats = self.value.getStats(),
            .pending = self.value.pending,
            .frame_end = self.value.frame_end_offset,
        };
    }

    pub fn init(allocator: std.mem.Allocator, io: std.Io, width: u32, height: u32) !Fixture {
        return initWithOptions(allocator, io, width, height, transport, .{});
    }

    pub fn initWithOptions(allocator: std.mem.Allocator, io: std.Io, width: u32, height: u32, output: session.Options, limits: context.Options) !Fixture {
        const owner = try context.Context.init(allocator, io, limits);
        errdefer owner.deinit() catch unreachable;
        const id = try owner.createSession(output);
        try owner.attachSessionRenderer(id, width, height, .{ .env_map = &environment });
        return .{
            .owner = owner,
            .id = id,
            .value = try owner.raw().getSession(id),
            .cli = try owner.raw().getSessionRenderer(id),
        };
    }

    pub fn deinit(self: Fixture) void {
        self.owner.cancelSession(self.id) catch unreachable;
        self.owner.deinit() catch unreachable;
    }

    pub fn drain(self: Fixture, bytes: []u8) ![]const u8 {
        var len: usize = 0;
        while (try self.owner.readOutput(self.id, bytes[len..])) |ticket| {
            len += ticket.len;
            try self.owner.completeOutput(self.id, ticket, .written);
        }
        try testing.expect(self.value.isDrained());
        return bytes[0..len];
    }

    pub fn drive(self: Fixture, now_ns: *u64, phase: session.TerminalPhase) !void {
        var bytes: [16 * 1024]u8 = undefined;
        _ = try self.driveOutput(now_ns, phase, &bytes, 256);
    }

    pub fn driveOutput(self: Fixture, now_ns: *u64, phase: session.TerminalPhase, bytes: []u8, limit: u32) ![]const u8 {
        var len: usize = 0;
        for (0..limit) |_| {
            const before = self.value.getStats().bytes_written;
            const result = try self.owner.pumpSession(self.id, now_ns.*, 1);
            try testing.expect(self.value.getStats().bytes_written - before <= session.control_packet_bytes_max);
            switch (result.status) {
                .output_pending => len += (try self.drain(bytes[len..])).len,
                .wait_until => now_ns.* = result.deadline_ns.?,
                .again => {},
                .idle, .closed => {
                    try testing.expectEqual(phase, self.value.getTerminalState().phase);
                    return bytes[0..len];
                },
            }
        }
        return error.TestUnexpectedResult;
    }

    fn paint(self: Fixture, text: []const u8) !void {
        try self.cli.getNextBuffer().drawText(text, 0, 0, ansi.rgbColor(255, 255, 255, 255), null, 0);
    }
};

test "Scene feedback gates setup and suspension without stranding terminal restoration" {
    const f = try Fixture.init(testing.allocator, testing.io, 4, 2);
    defer f.deinit();
    const root = try f.owner.sceneCreateNode(f.id, 0, 1);
    try f.owner.sceneSetHooks(root, 1, 1, 0, 0);
    const options: @import("../scene.zig").FrameOptions = .{
        .background = .{ 0, 0, 0, 255 },
        .use_mouse = false,
        .excluded_hit_num = 0,
        .max_layout_rounds = 8,
        .max_host_requests = 16,
    };
    var request = try f.owner.sceneFrameStep(f.id, null, options);
    try testing.expectError(error.FrameBusy, f.owner.setupSessionTerminal(f.id, .{}));
    try testing.expectEqual(.uninitialized, f.value.getTerminalState().phase);
    try f.owner.sceneFrameCancel(f.id, request.frame_id);
    try f.owner.setupSessionTerminal(f.id, .{});
    var now_ns: u64 = 0;
    try f.drive(&now_ns, .active);
    request = try f.owner.sceneFrameStep(f.id, null, options);
    try testing.expectError(error.FrameBusy, f.owner.suspendSession(f.id));
    try testing.expectEqual(.active, f.value.getTerminalState().phase);
    try testing.expectEqual(request, f.value.scene.?.attempt.?.pending.?);
    try f.owner.beginSessionClose(f.id);
    try testing.expect(f.value.scene.?.attempt == null);
    try f.drive(&now_ns, .restored);
    try testing.expect(f.value.canDestroy());
    try testing.expectEqual(@as(u64, 0), f.cli.renderStats.frameCount);
}

test "Session suspension rejection preserves synchronous preparation" {
    const SuspendProbe = struct {
        var target: *session.Session = undefined;
        var rejection: ?anyerror = null;
        var calls: u32 = 0;

        fn measure(_: u64, _: u32, _: u32, _: f32, _: u32, _: f32, _: u32, result: *yoga.ExternalYogaSize) callconv(.c) void {
            calls += 1;
            target.suspendTerminal() catch |err| {
                rejection = err;
            };
            result.* = .{ .width = 1, .height = 1 };
        }
    };
    const f = try Fixture.init(testing.allocator, testing.io, 8, 2);
    defer f.deinit();
    const root = try f.owner.sceneCreateNode(f.id, 0, 1);
    try f.owner.sceneSetHooks(root, 1, 1, 8, 2);
    try f.owner.setupSessionTerminal(f.id, .{});
    var now_ns: u64 = 0;
    try f.drive(&now_ns, .active);
    const child = try f.owner.sceneCreateNode(f.id, 6, 2);
    try f.owner.sceneMoveNode(child, root, 0);
    SuspendProbe.target = f.value;
    SuspendProbe.rejection = null;
    SuspendProbe.calls = 0;
    try f.owner.sceneSetMeasure(child, &SuspendProbe.measure);
    const synchronous = try f.owner.sceneFrameStep(f.id, null, scene_options);
    try testing.expect(SuspendProbe.calls > 0);
    try testing.expectEqual(error.FrameBusy, SuspendProbe.rejection.?);
    try testing.expectEqual(@as(u32, 1), synchronous.kind);
    try testing.expectError(error.FrameBusy, f.owner.suspendSession(f.id));
    try testing.expectEqual(.active, f.value.getTerminalState().phase);
    try testing.expectEqualDeep(synchronous, f.value.scene.?.attempt.?.pending.?);
}

test "Session suspended resize accepts queued output and preserves rendering gates" {
    const f = try Fixture.init(testing.allocator, testing.io, 4, 2);
    defer f.deinit();
    _ = try f.owner.sceneCreateNode(f.id, 0, 1);
    var now_ns: u64 = 0;
    var bytes: [4096]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{});
    try f.drive(&now_ns, .active);
    try f.owner.suspendSession(f.id);
    try testing.expectError(error.TerminalInactive, f.owner.resizeSessionRenderer(f.id, 2, 4));
    try f.drive(&now_ns, .suspended);

    try f.owner.writeSession(f.id, "shell");
    const written = f.value.getStats().bytes_written;
    try f.owner.resizeSessionRenderer(f.id, 3, 3);
    const ticket = (try f.owner.readOutput(f.id, bytes[0..2])).?;
    try f.owner.resizeSessionRenderer(f.id, 2, 4);
    try testing.expectEqual(@as(u32, 2), f.cli.width);
    try testing.expectEqual(@as(u32, 4), f.cli.height);
    try testing.expectEqual(@as(u32, 2), f.cli.getCurrentBuffer().width);
    try testing.expectEqual(@as(u32, 4), f.cli.getNextBuffer().height);
    try testing.expectEqual(written, f.value.getStats().bytes_written);
    try f.owner.completeOutput(f.id, ticket, .written);
    try testing.expectEqualStrings("ell", try f.drain(&bytes));
    try testing.expectEqual(.suspended, f.value.getTerminalState().phase);
    try testing.expectError(error.TerminalInactive, f.owner.renderSession(f.id, true));
    try testing.expectError(error.TerminalInactive, f.owner.scenePaint(f.id, .{ 0, 0, 0, 255 }, false, 0));
    try f.owner.resumeSession(f.id);
    try testing.expectError(error.TerminalInactive, f.owner.resizeSessionRenderer(f.id, 4, 2));
    try f.drive(&now_ns, .active);
    _ = try f.owner.scenePaint(f.id, .{ 0, 0, 0, 255 }, false, 0);
}

test "Session terminal rejects invalid setup and preserves a rejected control draft" {
    const owner = try context.Context.init(testing.allocator, testing.io, .{});
    defer owner.deinit() catch unreachable;
    {
        const id = try owner.createSession(.{
            .chunk_size = 1024,
            .chunk_count = 5,
            .span_capacity = 5,
            .control_capacity = 0,
        });
        try owner.attachSessionRenderer(id, 4, 2, .{ .env_map = &environment });
        const value = try owner.raw().getSession(id);
        const cli = try owner.raw().getSessionRenderer(id);
        const before = cli.terminal;
        try testing.expectError(error.NoSpace, owner.setupSessionTerminal(id, .{}));
        try testing.expectEqualDeep(before, cli.terminal);
        try testing.expectEqual(.uninitialized, value.getTerminalState().phase);
        try owner.destroy(id);
    }

    const f = try Fixture.init(testing.allocator, testing.io, 4, 2);
    defer f.deinit();
    const original = f.cli.terminal;
    try testing.expectError(error.InvalidOptions, f.owner.setupSessionTerminal(f.id, .{ .kitty_keyboard_flags = 32 }));
    try testing.expectEqualDeep(original, f.cli.terminal);
    try testing.expectEqual(.uninitialized, f.value.getTerminalState().phase);
    try f.owner.setupSessionTerminal(f.id, .{ .kitty_keyboard_flags = 31 });
    const before = f.snapshot();
    const reservation = f.value.output.control_sequence;
    try f.value.output.setControlSequenceReservation(.{ .bytes = 1, .spans = 1 });
    try testing.expectError(error.NoSpace, f.owner.pumpSession(f.id, 100, 1));
    try testing.expectEqualDeep(before, f.snapshot());
    try testing.expect(f.value.last_pump_ns == null);
    try f.value.output.setControlSequenceReservation(reservation);
    var now_ns: u64 = 0;
    try f.drive(&now_ns, .active);
}

test "Session terminal main-screen reservation is chunked and repositions once" {
    const f = try Fixture.init(testing.allocator, testing.io, 1, 8195);
    defer f.deinit();
    var bytes: [4096]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{ .use_alternate_screen = false });
    for (0..2) |_| {
        try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, 0, 1)).status);
        _ = try f.drain(&bytes);
    }
    for ([_]usize{ 4096, 4096, 2 }) |count| {
        const before = f.value.getStats().bytes_written;
        try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, 0, 1)).status);
        try testing.expectEqual(count, f.value.getStats().bytes_written - before);
        const rows = try f.drain(&bytes);
        try testing.expectEqual(count, rows.len);
        try testing.expect(std.mem.allEqual(u8, rows, '\n'));
        try testing.expectEqual(.setting_up, f.value.getTerminalState().phase);
    }
    try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, 0, 1)).status);
    try testing.expect(std.mem.find(u8, try f.drain(&bytes), "\x1b[8194A") != null);
    try testing.expectEqual(.idle, (try f.owner.pumpSession(f.id, 0, 1)).status);
    try testing.expectEqual(.active, f.value.getTerminalState().phase);
}

/// Counts the rows reserved after the last screen setup and checks the matching cursor return.
fn expectReservedRows(output: []const u8, rows: usize, moves_up: bool) !void {
    const start = std.mem.findLast(u8, output, ansi.ANSI.saveCursorState ++ "\n").?;
    try testing.expectEqual(rows, std.mem.count(u8, output[start..], "\n"));
    var up: [16]u8 = undefined;
    const sequence = try std.fmt.bufPrint(&up, "\x1b[{d}A", .{rows});
    try testing.expectEqual(moves_up, std.mem.find(u8, output[start..], sequence) != null);
}

test "Session terminal setup reserves main-screen rows and repositions by the accepted rows" {
    const cases = [_]struct { render_offset: u32, changed_offset: ?u32 = null, resumed: bool = false, moves_up: bool }{
        .{ .render_offset = 0, .moves_up = true },
        // Split setup scrolls shell output above the footer, as on main.
        .{ .render_offset = 2, .moves_up = false },
        // A split change after the query packet cannot unpair emitted rows and their return.
        .{ .render_offset = 0, .changed_offset = 1, .moves_up = true },
        // Resume fixes its rows before a pending suspended snapshot moves the footer.
        .{ .render_offset = 0, .resumed = true, .moves_up = true },
    };
    for (cases) |case| {
        const f = try Fixture.init(testing.allocator, testing.io, 4, 3);
        defer f.deinit();
        var now_ns: u64 = 0;
        var bytes: [16 * 1024]u8 = undefined;
        _ = try f.value.splitControl(.{ .render_offset = case.render_offset });
        try f.owner.setupSessionTerminal(f.id, .{ .use_alternate_screen = false, .reply_sentinel = true });
        try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
        var len = (try f.drain(&bytes)).len;
        if (case.changed_offset) |offset| _ = try f.value.splitControl(.{ .render_offset = offset });
        len += (try f.driveOutput(&now_ns, .active, bytes[len..], 32)).len;
        if (case.resumed) {
            try f.owner.suspendSession(f.id);
            try f.drive(&now_ns, .suspended);
            const snapshot = try f.owner.raw().getBuffer(try f.owner.createBuffer(4, 1, .{}));
            const commits = [_]renderer.SplitSnapshot{.{ .snapshot = snapshot, .row_columns = 4 }};
            try testing.expectEqual(.pending, try f.value.renderSplit(null, &commits, 2, false));
            try f.owner.resumeSession(f.id);
            len = (try f.driveOutput(&now_ns, .active, &bytes, 64)).len;
            try testing.expectEqual(@as(u32, 2), f.cli.renderOffset);
        }
        try expectReservedRows(bytes[0..len], 2, case.moves_up);
        // The main screen gets no drawing probe, and only setup ends its replies with DA1.
        try testing.expect(std.mem.find(u8, bytes[0..len], "\x1b]66;") == null);
        try testing.expectEqual(!case.resumed, std.mem.find(u8, bytes[0..len], ansi.ANSI.primaryDeviceAttrs) != null);
    }
}

const Draws = enum { none, width_only, scaled };

/// Replays setup bytes on a `rows`-row screen whose cursor starts at column 5 of `start_row`, in a terminal that
/// ignores OSC 66, draws its widths only as foot does (`s=2` is a 1-cell space), or draws scaled text as kitty does
/// (`s=2` covers two rows and two columns), and writes its answer to each cursor position request. Fails when a probe draws on the main screen, which holds history, or
/// past the bottom row, where kitty scrolls. Each screen has its own saved cursor (xterm, kitty, foot, libghostty),
/// which holds another app's state (charset, reverse video) until setup saves its own: restoring that fails.
/// Returns the final cursor position.
fn replayProbe(bytes: []const u8, rows: u32, start_row: u32, draws: Draws, replies: *std.Io.Writer) ![2]u32 {
    var row = start_row;
    var col: u32 = 5;
    var saved: [2]?[2]u32 = .{ null, null };
    var alternate = false;
    var i: usize = 0;
    while (i < bytes.len) : (i += 1) {
        if (bytes[i] == '\n') row = @min(rows, row + 1);
        if (bytes[i] == '\r') col = 1;
        if (bytes[i] != 0x1b) continue;
        i += 1;
        if (bytes[i] == '[') {
            const start = i + 1;
            i = start;
            while (bytes[i] < 0x40 or bytes[i] > 0x7e) i += 1;
            const params = bytes[start..i];
            const n = std.fmt.parseInt(u32, params, 10) catch 1;
            switch (bytes[i]) {
                'A' => row -= @min(n, row - 1),
                'B' => row = @min(rows, row + n),
                'H' => {
                    var parts = std.mem.splitScalar(u8, params, ';');
                    row = std.fmt.parseInt(u32, parts.first(), 10) catch 1;
                    col = std.fmt.parseInt(u32, parts.next() orelse "", 10) catch 1;
                },
                's' => if (params.len == 0) {
                    saved[@intFromBool(alternate)] = .{ row, col };
                },
                'u' => if (params.len == 0) {
                    const back = saved[@intFromBool(alternate)] orelse return error.TestUnexpectedResult;
                    row = back[0];
                    col = back[1];
                },
                'n' => if (std.mem.eql(u8, params, "6")) try replies.print("\x1b[{d};{d}R", .{ row, col }),
                'h', 'l' => if (std.mem.eql(u8, params, "?1049")) {
                    alternate = bytes[i] == 'h';
                },
                // Setup bytes move the cursor no other way.
                'f', 'd', 'E', 'F', 'G' => return error.TestUnexpectedResult,
                else => {},
            }
        } else if (std.mem.findScalar(u8, "]P_", bytes[i]) != null) {
            const end = i + std.mem.findAny(u8, bytes[i..], "\x07\x1b").?;
            if (std.mem.startsWith(u8, bytes[i..end], "]66;")) {
                try testing.expect(alternate);
                const scale: u32 = if (std.mem.find(u8, bytes[i..end], "s=2") != null) 2 else 1;
                try testing.expect(row + scale - 1 <= rows);
                col += switch (draws) {
                    .none => 0,
                    .width_only => 1,
                    .scaled => scale,
                };
            }
            i = end + @intFromBool(bytes[end] == 0x1b);
        }
    }
    return .{ row, col };
}

test "Session terminal setup probes OSC 66 only on the alternate screen" {
    const screen_rows = 6;
    // The main screen with a split footer pinned to the bottom or at full height (capture and passthrough send
    // the same setup bytes), and alternate screens of 1 to 6 rows; each kind of OSC 66 terminal; sentinel and
    // clock mode. Only an alternate screen of 3 rows or more fits the probe's 2-row cell below row 1.
    for ([_]bool{ false, true }) |alternate| for ([_]u32{ 1, 2, 3, 4, screen_rows }) |height| for (std.enums.values(Draws)) |draws| for ([_]bool{ false, true }) |sentinel| for (1..screen_rows + 1) |start_row| {
        const rows = if (alternate) height else screen_rows;
        if (start_row > rows) continue;
        const probed = alternate and height >= 3;
        errdefer std.debug.print("alternate={} height={} draws={t} sentinel={} start_row={}\n", .{ alternate, height, draws, sentinel, start_row });
        const f = try Fixture.init(testing.allocator, testing.io, 8, height);
        defer f.deinit();
        var now_ns: u64 = 0;
        var bytes: [16 * 1024]u8 = undefined;
        _ = try f.value.splitControl(.{ .render_offset = screen_rows - height });
        try f.owner.setupSessionTerminal(f.id, .{ .use_alternate_screen = alternate, .reply_sentinel = sentinel });
        try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
        var len = (try f.drain(&bytes)).len;
        // The startup report, then Shift+F3, which sends a cursor report's bytes, before any probe was written.
        var startup: [16]u8 = undefined;
        try f.value.control(.{ .capability_response = try std.fmt.bufPrint(&startup, "\x1b[{d};5R\x1b[1;2R", .{start_row}) });
        try testing.expect(!f.cli.terminal.caps.explicit_width);
        // A kitty XTVERSION before the probe: it decides only where no probe runs.
        try f.value.control(.{ .capability_response = "\x1bP>|kitty(0.40.0)\x1b\\" });
        try testing.expectEqual(!probed, f.cli.terminal.caps.explicit_width);
        len += (try f.driveOutput(&now_ns, .active, bytes[len..], 32)).len;
        const output = bytes[0..len];
        // One DA1 either way; the sentinel's follows every other query of the setup.
        try testing.expectEqual(@as(usize, 1), std.mem.count(u8, output, ansi.ANSI.primaryDeviceAttrs));
        try testing.expectEqual(sentinel, std.mem.endsWith(u8, output, ansi.ANSI.primaryDeviceAttrs));
        var reply_bytes: [64]u8 = undefined;
        var replies: std.Io.Writer = .fixed(&reply_bytes);
        const end = try replayProbe(output, rows, @intCast(start_row), draws, &replies);
        // The alternate screen reserves no rows, so the probe hands the cursor back where it started.
        if (alternate) try testing.expectEqual([2]u32{ @intCast(start_row), 5 }, end);
        // Each probe reply, then Shift+F3 and a repeated startup report, which a host may forward as replies.
        var reports = std.mem.splitScalar(u8, replies.buffered(), 'R');
        _ = reports.first();
        while (reports.next()) |report| if (report.len != 0) {
            var fed: [48]u8 = undefined;
            try f.value.control(.{ .capability_response = try std.fmt.bufPrint(&fed, "{s}R\x1b[1;2R\x1b[{d};5R", .{ report, start_row }) });
        };
        try testing.expectEqual(!probed or draws != .none, f.cli.terminal.caps.explicit_width);
        try testing.expectEqual(!probed or draws == .scaled, f.cli.terminal.caps.scaled_text);
        // Resume keeps the capabilities and draws no probe.
        try f.owner.suspendSession(f.id);
        try f.drive(&now_ns, .suspended);
        try f.owner.resumeSession(f.id);
        try testing.expect(std.mem.find(u8, try f.driveOutput(&now_ns, .active, &bytes, 32), "\x1b]66;") == null);
    };
}

test "Session terminal Windows cursor-row work remains bounded at the saved-row limit" {
    const f = try Fixture.init(testing.allocator, testing.io, 4, 2);
    defer f.deinit();
    var now_ns: u64 = 0;
    var bytes: [4096]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{});
    try f.drive(&now_ns, .active);
    try f.owner.suspendSession(f.id);
    // Enter the Windows-only row step directly so Linux exercises the per-pump bound.
    const packet_rows_max = 4096 / ansi.ANSI.reverseIndex.len;
    f.value.lifecycle.step = .restore_rows;
    f.value.lifecycle.rows_remaining = packet_rows_max + 10;
    try f.value.output.setControlSequenceReservation(.{ .bytes = 40 * 4096, .spans = 40 });
    var rows: u32 = 0;
    while (f.value.lifecycle.rows_remaining != 0) {
        const previous = f.value.lifecycle.rows_remaining;
        try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
        const packet = try f.drain(&bytes);
        const count = previous - f.value.lifecycle.rows_remaining;
        try testing.expect(count <= packet_rows_max);
        try testing.expectEqual(count * ansi.ANSI.reverseIndex.len, packet.len);
        rows += count;
    }
    try testing.expectEqual(packet_rows_max + 10, rows);
    try testing.expect(rows > packet_rows_max);
    try f.owner.beginSessionClose(f.id);
    try f.drive(&now_ns, .restored);
}

test "Session terminal close interrupts setup frames and suspension without closing the feed early" {
    for ([_]enum { setup, frame, suspension }{ .setup, .frame, .suspension }) |phase| {
        const f = try Fixture.init(testing.allocator, testing.io, 4, 2);
        defer f.deinit();
        var now_ns: u64 = 0;
        var bytes: [4096]u8 = undefined;
        try f.owner.setupSessionTerminal(f.id, .{});
        if (phase == .setup) {
            _ = try f.owner.pumpSession(f.id, now_ns, 1);
        } else {
            try f.drive(&now_ns, .active);
            try f.paint("new");
            try testing.expectEqual(.pending, try f.owner.renderSession(f.id, true));
            if (phase == .suspension) try f.owner.suspendSession(f.id);
        }
        const ticket = (try f.owner.readOutput(f.id, bytes[0..1])).?;
        try f.owner.beginSessionClose(f.id);
        try f.owner.beginSessionClose(f.id);
        try testing.expectEqual(.closing, f.value.state);
        try testing.expect(!f.value.output.closed);
        try testing.expectError(error.SessionClosed, f.owner.writeSession(f.id, ""));
        try testing.expectError(error.SessionClosed, f.owner.renderSession(f.id, false));
        try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 32)).status);
        try f.owner.completeOutput(f.id, ticket, .written);
        _ = try f.drain(&bytes);
        try testing.expectEqual(.closing, f.value.state);
        try testing.expect(!f.value.output.closed);
        try f.drive(&now_ns, .restored);
        try testing.expectEqual(.closed, f.value.state);
        try testing.expect(f.value.output.closed);
        try testing.expect(now_ns >= 2 * session.cursor_settle_ns);
        try testing.expectEqual(@as(u64, if (phase == .setup) 0 else 1), f.cli.getRenderStats().frameCount);
    }
}

test "Session terminal close clears the main screen only after setup or resume claimed it" {
    // Setup publishes query, screen, rows, then enable; resume starts at the screen packet.
    // A remote client is not ConPTY, so it gets no Windows row teardown; auto mode may run under Windows sshd (issue 454).
    const cases = [_]struct { packets: ?u32, resumed: bool = false, render_offset: u32 = 0, mode: @FieldType(session.RendererOptions, "remote_mode") = .local, clears: bool }{
        .{ .packets = 0, .clears = false },
        .{ .packets = 1, .clears = false },
        .{ .packets = 3, .clears = false },
        .{ .packets = 3, .render_offset = 2, .clears = false },
        .{ .packets = 1, .resumed = true, .clears = false },
        .{ .packets = null, .clears = true },
        .{ .packets = null, .render_offset = 2, .clears = true },
        .{ .packets = null, .resumed = true, .clears = true },
        .{ .packets = null, .mode = .auto, .clears = true },
        .{ .packets = null, .mode = .remote, .clears = true },
    };
    for (cases) |case| {
        const f = try Fixture.init(testing.allocator, testing.io, 4, 3);
        defer f.deinit();
        var now_ns: u64 = 0;
        var bytes: [16 * 1024]u8 = undefined;
        f.cli.terminal.opts.remote_mode = case.mode;
        if (case.mode == .auto) try f.cli.terminal.setHostEnvVar(testing.allocator, "SSH_CONNECTION", "1");
        _ = try f.value.splitControl(.{ .render_offset = case.render_offset });
        try f.owner.setupSessionTerminal(f.id, .{ .use_alternate_screen = false });
        if (case.resumed) {
            try f.drive(&now_ns, .active);
            try f.owner.suspendSession(f.id);
            try f.drive(&now_ns, .suspended);
            try f.owner.resumeSession(f.id);
        }
        if (case.packets) |packets| {
            for (0..packets) |_| {
                try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
                _ = try f.drain(&bytes);
            }
        } else try f.drive(&now_ns, .active);
        if (case.packets == null) try f.value.control(.{ .capability_response = "\x1b[3;1R" });
        try f.owner.beginSessionClose(f.id);
        const restoration = try f.driveOutput(&now_ns, .restored, &bytes, 32);
        try testing.expectEqual(case.clears, std.mem.find(u8, restoration, ansi.ANSI.eraseBelowCursor) != null);
        const conpty = builtin.os.tag == .windows and case.mode != .remote and case.clears and case.render_offset == 0;
        try testing.expectEqual(@as(usize, if (conpty) 2 else 0), std.mem.count(u8, restoration, ansi.ANSI.reverseIndex));
        try testing.expect(std.mem.endsWith(u8, restoration, ansi.ANSI.showCursor));
    }
}

test "Session terminal random operation sequences preserve rejected state and always close" {
    var prng = std.Random.DefaultPrng.init(0x5e55_1013);
    const random = prng.random();
    for (0..256) |_| {
        const f = try Fixture.init(testing.allocator, testing.io, 4, 3);
        defer f.deinit();
        var now_ns: u64 = 0;
        var bytes: [16 * 1024]u8 = undefined;
        var ticket: ?session.OutputTicket = null;
        // Most runs exercise managed transitions; the rest keep raw output.
        if (random.uintLessThan(u8, 8) != 0) try f.owner.setupSessionTerminal(f.id, .{ .use_alternate_screen = random.boolean() });
        for (0..96) |_| {
            const before = f.snapshot();
            // Weighted toward pumping so most runs reach every phase; early close is rare.
            const result: anyerror!void = switch (random.uintLessThan(u8, 32)) {
                0...2 => f.owner.setupSessionTerminal(f.id, .{ .use_alternate_screen = random.boolean() }),
                3, 4 => f.owner.suspendSession(f.id),
                5, 6 => f.owner.resumeSession(f.id),
                7 => if (random.uintLessThan(u8, 4) == 0) f.owner.beginSessionClose(f.id),
                8...19 => blk: {
                    now_ns += random.uintLessThan(u64, 2 * session.cursor_settle_ns);
                    _ = f.owner.pumpSession(f.id, now_ns, random.intRangeAtMost(u32, 1, 3)) catch |err| break :blk err;
                    if (ticket == null) _ = try f.drain(&bytes);
                },
                20, 21 => blk: {
                    if (ticket) |accepted| {
                        ticket = null;
                        break :blk f.owner.completeOutput(f.id, accepted, .written);
                    }
                    ticket = f.owner.readOutput(f.id, bytes[0..random.intRangeAtMost(usize, 1, 4096)]) catch |err| break :blk err;
                },
                22 => f.owner.writeSession(f.id, "raw"),
                23 => f.value.control(.{ .title = "t" }),
                24 => f.owner.resizeSessionRenderer(f.id, 4, random.intRangeAtMost(u32, 2, 3)),
                25 => blk: {
                    _ = f.value.splitControl(.{ .render_offset = random.uintAtMost(u32, 1) }) catch |err| break :blk err;
                },
                26 => blk: {
                    // Cursor intent is accepted in every open phase and emits nothing until a frame.
                    const reservation = f.value.output.control_sequence;
                    const style: @TypeOf(f.cli.terminal.state.cursor.style) = if (random.boolean()) .line else .block;
                    f.owner.controlSession(f.id, .{ .cursor = .{ .style = style, .blinking = true } }) catch |err| {
                        try testing.expect(f.value.state != .open);
                        break :blk err;
                    };
                    try testing.expectEqual(style, f.cli.terminal.state.cursor.style);
                    try testing.expectEqualDeep(before.stats, f.value.getStats());
                    try testing.expectEqualDeep(reservation, f.value.output.control_sequence);
                },
                else => blk: {
                    // Rendering before setup forbids setup; keep most runs managed.
                    if (f.value.lifecycle.phase == .uninitialized and random.uintLessThan(u8, 8) != 0) break :blk;
                    // Raw renderer drawing is valid only between presentations.
                    if (f.value.frame_end_offset == null) try f.paint("x");
                    _ = f.owner.renderSession(f.id, random.boolean()) catch |err| break :blk err;
                },
            };
            if (result) |_| {} else |_| try testing.expectEqualDeep(before, f.snapshot());
        }
        if (ticket) |accepted| try f.owner.completeOutput(f.id, accepted, .written);
        try f.owner.beginSessionClose(f.id);
        for (0..256) |_| {
            const result = try f.owner.pumpSession(f.id, now_ns, 4);
            switch (result.status) {
                .closed => break,
                .output_pending => _ = try f.drain(&bytes),
                .wait_until => now_ns = result.deadline_ns.?,
                .again, .idle => {},
            }
        }
        try testing.expectEqual(.closed, f.value.state);
        try testing.expect(f.value.canDestroy());
    }
}

test "Session terminal failed cleanup retains committed images and frame state until explicit cancel" {
    const f = try Fixture.init(testing.allocator, testing.io, 4, 2);
    defer f.deinit();
    const pixels = try image.createFromRgba(testing.allocator, &.{ 255, 0, 0, 255 }, 1, 1, 4);
    defer pixels.deinit();
    var now_ns: u64 = 0;
    var bytes: [4096]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{});
    try f.drive(&now_ns, .active);
    try f.paint("old");
    try testing.expect(try f.cli.getNextBuffer().drawImage(pixels, 1, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, .kitty));
    try testing.expect(try f.cli.getNextBuffer().drawImage(pixels, 2, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, .kitty));
    try testing.expectEqual(.pending, try f.owner.renderSession(f.id, true));
    _ = try f.drain(&bytes);
    const image_state = f.cli.currentImages.items[0];
    const buffer = f.cli.currentRenderBuffer;
    const stats = f.cli.getRenderStats();
    try f.owner.beginSessionClose(f.id);
    try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
    const partial = (try f.owner.readOutput(f.id, bytes[0..1])).?;
    // A late close keeps the first image's deletion, queued while the second is still to delete (#1875).
    try f.owner.dropSessionOutput(f.id);
    try f.owner.completeOutput(f.id, partial, .written);
    const failed = (try f.owner.readOutput(f.id, &bytes)).?;
    const retained = f.value.getStats();
    try f.owner.completeOutput(f.id, failed, .failed);
    try testing.expectEqual(.failed, f.value.getTerminalState().phase);
    try testing.expectEqualDeep(retained, f.value.getStats());
    try testing.expectEqualDeep(image_state, f.cli.currentImages.items[0]);
    try testing.expect(buffer == f.cli.currentRenderBuffer);
    try testing.expectEqualDeep(stats, f.cli.getRenderStats());
    try testing.expectError(error.SessionFailed, f.owner.pumpSession(f.id, now_ns, 32));
    try testing.expectError(error.SessionFailed, f.value.pumpExit());
    try testing.expectEqualDeep(retained, f.value.getStats());
    try testing.expectError(error.SessionFailed, f.owner.resumeSession(f.id));
    try testing.expectError(error.SessionFailed, f.owner.beginSessionClose(f.id));
    try testing.expectError(error.SessionFailed, f.owner.readOutput(f.id, &bytes));
    try testing.expectError(error.ContextBusy, f.owner.destroy(f.id));
    try testing.expectError(error.ContextBusy, f.owner.deinit());
    try f.owner.cancelSession(f.id);
    try testing.expectEqual(.cancelled, f.value.getTerminalState().phase);
    try testing.expectError(error.SessionCancelled, f.value.pumpExit());
    try testing.expect(f.value.canDestroy());
    try testing.expectError(error.StaleRequest, f.owner.completeOutput(f.id, failed, .written));
}

test "Session terminal clocks and budgets reject without partial state including the final u64 deadline" {
    const f = try Fixture.init(testing.allocator, testing.io, 4, 2);
    defer f.deinit();
    var now_ns: u64 = 100;
    var bytes: [4096]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{});
    try f.drive(&now_ns, .active);
    try f.owner.beginSessionClose(f.id);
    for (0..2) |_| {
        try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 32)).status);
        _ = try f.drain(&bytes);
    }
    const before = f.value.lifecycle;
    const stats = f.value.getStats();
    try testing.expectError(error.InvalidClock, f.owner.pumpSession(f.id, now_ns - 1, 1));
    try testing.expectError(error.InvalidClock, f.owner.pumpSession(f.id, std.math.maxInt(u64), 1));
    try testing.expectError(error.InvalidClock, f.owner.pumpSession(f.id, std.math.maxInt(u64) - 2 * session.cursor_settle_ns + 1, 1));
    try testing.expectError(error.InvalidBudget, f.owner.pumpSession(f.id, now_ns, 0));
    try testing.expectEqualDeep(before, f.value.lifecycle);
    try testing.expectEqualDeep(stats, f.value.getStats());
    try testing.expectEqual(now_ns, f.value.last_pump_ns.?);
    now_ns = std.math.maxInt(u64) - 2 * session.cursor_settle_ns;
    const first = try f.owner.pumpSession(f.id, now_ns, std.math.maxInt(u32));
    now_ns = first.deadline_ns.?;
    const waiting = f.value.lifecycle;
    try testing.expectError(error.InvalidClock, f.owner.pumpSession(f.id, now_ns + 1, 32));
    try testing.expectEqualDeep(waiting, f.value.lifecycle);
    try testing.expectEqual(.again, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
    try testing.expectError(error.InvalidClock, f.owner.pumpSession(f.id, now_ns + 1, 1));
    try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
    _ = try f.drain(&bytes);
    const second = try f.owner.pumpSession(f.id, now_ns, 32);
    try testing.expectEqual(std.math.maxInt(u64), second.deadline_ns.?);
    try testing.expectEqual(.closed, (try f.owner.pumpSession(f.id, second.deadline_ns.?, 32)).status);
}

pub const Probe = struct {
    time_us: i64 = 0,
    clocks: u32 = 0,
    sleeps: u32 = 0,

    pub fn io(self: *Probe) std.Io {
        return .{ .userdata = self, .vtable = &vtable };
    }

    const vtable: std.Io.VTable = blk: {
        var value = std.Io.failing.vtable.*;
        value.now = now;
        value.sleep = sleep;
        break :blk value;
    };

    fn now(data: ?*anyopaque, _: std.Io.Clock) std.Io.Timestamp {
        const self: *Probe = @ptrCast(@alignCast(data.?));
        self.clocks += 1;
        return .{ .nanoseconds = @as(i96, self.time_us) * 1000 };
    }

    fn sleep(data: ?*anyopaque, _: std.Io.Timeout) std.Io.Cancelable!void {
        const self: *Probe = @ptrCast(@alignCast(data.?));
        self.sleeps += 1;
    }
};

test "Session exit pump preserves output order and restoration without clocks or sleeps" {
    // A late close (`drop`) keeps the held copy and queued restoration, and drops the rest of the output.
    for ([_][2]bool{ .{ false, false }, .{ true, false }, .{ false, true }, .{ true, true } }) |mode| {
        const closing, const drop = mode;
        var failing = testing.FailingAllocator.init(testing.allocator, .{});
        var probe: Probe = .{};
        const io: std.Io = .{ .userdata = &probe, .vtable = &Probe.vtable };
        const f = try Fixture.init(failing.allocator(), io, 4, 2);
        defer f.deinit();
        var now_ns: u64 = 100;
        try f.owner.setupSessionTerminal(f.id, .{});
        try f.drive(&now_ns, .active);
        if (closing) {
            try f.owner.beginSessionClose(f.id);
            try testing.expectEqual(.output_pending, (try f.value.pump(now_ns, 32)).status);
            try testing.expect(!f.cli.terminal.state.alt_screen);
        } else {
            try f.value.write("queued-before-exit");
        }
        var bytes: [8192]u8 = undefined;
        // The held copy starts inside its span.
        try f.value.completeOutput((try f.value.readOutput(bytes[0..1])).?, .written);
        const ticket = (try f.value.readOutput(bytes[1..2])).?;
        const clocks = probe.clocks;
        const allocated = failing.allocated_bytes;
        failing.fail_index = failing.alloc_index;
        failing.resize_fail_index = failing.resize_index;
        if (drop) try f.owner.dropSessionOutput(f.id);
        try testing.expectEqual(.output_pending, try f.value.pumpExit());
        try testing.expectEqualDeep(ticket, f.value.pending.?);
        try f.value.completeOutput(ticket, .written);
        var len: usize = 1 + ticket.len;
        for (0..32) |_| {
            switch (try f.value.pumpExit()) {
                .output_pending => len += (try f.drain(bytes[len..])).len,
                .again => {},
                .closed => break,
                else => return error.TestUnexpectedResult,
            }
        }
        try testing.expectEqual(.closed, f.value.state);
        try testing.expectEqual(.restored, f.value.getTerminalState().phase);
        try testing.expectEqual(now_ns, f.value.last_pump_ns.?);
        try testing.expectEqual(clocks, probe.clocks);
        try testing.expectEqual(@as(u32, 0), probe.sleeps);
        try testing.expectEqual(allocated, failing.allocated_bytes);
        try testing.expect(!failing.has_induced_failure);
        const output = bytes[0..len];
        if (!closing) try testing.expectEqual(!drop, std.mem.startsWith(u8, output, "queued-before-exit"));
        if (drop) try testing.expect(std.mem.find(u8, output, "eued") == null);
        try testing.expect(std.mem.find(u8, output, "\x1b[?1049l") != null);
        try testing.expect(std.mem.find(u8, output, "\x1b[?2004l") != null);
        try testing.expect(std.mem.endsWith(u8, output, ansi.ANSI.showCursor));
        try testing.expect(f.value.canDestroy());
    }
}

test "Session late close restores the modes that dropped output changed" {
    // A drop can cut a frame inside its synchronized update, or drop a queued packet that the terminal model
    // already counts as written. The far terminal must still end on the main screen with its modes reset. Raw
    // output after a completed suspend is dropped too, whatever images the suspend deleted. Each screen switch
    // counts as made only once it reached the terminal: the restore leaves the alternate screen exactly once and
    // clears only the main screen it ends on.
    const Case = enum { frame, kitty_off, kitty_switch, main_screen, after_suspend, main_done, alt_dropped, in_flight, alt_main, alt_title };
    for (std.enums.values(Case)) |case| {
        const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, .{ .chunk_size = 4096, .chunk_count = 8, .span_capacity = 8, .control_capacity = 4096 }, .{});
        defer f.deinit();
        var now_ns: u64 = 0;
        var bytes: [32 * 1024]u8 = undefined;
        // Each alt_ case starts on the main screen and switches to the alternate one.
        const alt_switch = case == .alt_dropped or case == .alt_main or case == .alt_title;
        const switched = case == .in_flight or case == .alt_main or case == .alt_title;
        try f.owner.setupSessionTerminal(f.id, .{ .kitty_keyboard_flags = 5, .use_alternate_screen = !alt_switch });
        var len = (try f.driveOutput(&now_ns, .active, &bytes, 256)).len;
        const kitty_reply: session.Control = .{ .capability_response = "\x1b[?0u\x1b[?2027;0$y" };
        if (case != .kitty_switch) {
            try f.value.control(kitty_reply);
            len += (try f.drain(bytes[len..])).len;
        }
        if (case == .frame or case == .after_suspend) {
            const pixels = try image.createFromRgba(testing.allocator, &.{ 255, 0, 0, 255 }, 1, 1, 4);
            defer pixels.deinit();
            try f.paint("ab");
            try testing.expect(try f.cli.getNextBuffer().drawImage(pixels, 1, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, .kitty));
            try testing.expectEqual(.pending, try f.owner.renderSession(f.id, true));
        }
        if (case == .after_suspend) {
            len += (try f.drain(bytes[len..])).len;
            try f.owner.suspendSession(f.id);
            len += (try f.driveOutput(&now_ns, .suspended, bytes[len..], 256)).len;
        }
        if (case == .main_done) {
            try f.value.setScreen(false, 4, 2, "");
            len += (try f.drain(bytes[len..])).len;
        }
        if (switched) try f.value.setScreen(case != .in_flight, 4, 2, "") else if (case != .frame) try f.value.write("x");
        const ticket = if (case == .after_suspend) null else (try f.value.readOutput(bytes[len .. len + @as(usize, if (switched) 256 else 16)])).?;
        switch (case) {
            .frame, .after_suspend => {},
            .kitty_off => try f.value.control(.{ .kitty_keyboard_flags = 0 }),
            .kitty_switch => try f.value.control(kitty_reply),
            .main_screen => {
                try f.value.setScreen(false, 4, 2, "");
                try f.value.control(.{ .title = "t" });
            },
            .main_done, .in_flight => try f.value.write("y"),
            .alt_dropped => try f.value.setScreen(true, 4, 2, ""),
            .alt_main => try f.value.setScreen(false, 4, 2, ""),
            .alt_title => {
                // Packets without bytes behind the undelivered switch: with it, more than span_capacity of them.
                for (0..8) |_| try f.value.setScreen(true, 4, 2, "");
                try f.value.control(.{ .title = "t" });
            },
        }
        try f.owner.dropSessionOutput(f.id);
        if (ticket) |held| {
            try f.value.completeOutput(held, .written);
            len += held.len;
        } else try testing.expectEqual(@as(u32, 0), f.value.getStats().outstanding_spans);
        for (0..32) |_| {
            switch (try f.value.pumpExit()) {
                .output_pending => len += (try f.drain(bytes[len..])).len,
                .again => {},
                .closed => break,
                else => return error.TestUnexpectedResult,
            }
        }
        try testing.expectEqual(.restored, f.value.getTerminalState().phase);
        const output = bytes[0..len];
        var far = try vt_decode.newTerminal(4, 2);
        defer far.deinit(testing.allocator);
        var stream = far.vtStream();
        defer stream.deinit();
        stream.nextSlice("pre\r\n");
        stream.nextSlice(output);
        try testing.expectEqual(std.mem.count(u8, output, "\x1b[?1049h"), std.mem.count(u8, output, "\x1b[?1049l"));
        const shown = try far.plainString(testing.allocator);
        defer testing.allocator.free(shown);
        // A session that ends on the alternate screen leaves the shell's screen as it was, unless setup used the
        // main one; one on the main screen clears its own rows.
        const ends_main = case == .main_done or case == .alt_dropped or case == .in_flight;
        try testing.expectEqual(!ends_main and !alt_switch, std.mem.startsWith(u8, shown, "pre"));
        try testing.expectEqual(@as(usize, @intFromBool(ends_main)), std.mem.count(u8, output, "\x1b[H\x1b[J"));
        try testing.expect(!far.modes.get(.synchronized_output));
        try testing.expect(!far.modes.get(.grapheme_cluster));
        try testing.expectEqual(.primary, far.screens.active_key);
        for ([_]@TypeOf(far.screens.active_key){ .primary, .alternate }) |key| {
            if (far.screens.get(key)) |screen| try testing.expectEqual(@as(u5, 0), screen.kitty_keyboard.current().int());
        }
        // Ghostty VT does not track modifyOtherKeys level 1, so check that the last switch turns it off.
        const set = std.mem.lastIndexOf(u8, output, ansi.ANSI.modifyOtherKeysSet) orelse 0;
        try testing.expect(set < (std.mem.lastIndexOf(u8, output, ansi.ANSI.modifyOtherKeysReset) orelse 0));
    }
}

test "Session terminal pumps are allocation-free clock-free and independent after initialization" {
    var failing = testing.FailingAllocator.init(testing.allocator, .{});
    var probe: Probe = .{};
    const io: std.Io = .{ .userdata = &probe, .vtable = &Probe.vtable };
    const f = try Fixture.init(failing.allocator(), io, 4, 2);
    defer f.deinit();
    const sibling = try f.owner.createSession(transport);
    defer f.owner.cancelSession(sibling) catch unreachable;
    try f.owner.attachSessionRenderer(sibling, 1, 9000, .{ .env_map = &environment });
    const other: Fixture = .{
        .owner = f.owner,
        .id = sibling,
        .value = try f.owner.raw().getSession(sibling),
        .cli = try f.owner.raw().getSessionRenderer(sibling),
    };
    failing.fail_index = failing.alloc_index;
    failing.resize_fail_index = failing.resize_index;
    const allocated = failing.allocated_bytes;
    const clocks = probe.clocks;
    try f.owner.setupSessionTerminal(f.id, .{});
    try f.owner.setupSessionTerminal(sibling, .{ .use_alternate_screen = false });
    var first_ns: u64 = 1_000_000_000;
    var second_ns: u64 = 0;
    try f.drive(&first_ns, .active);
    try testing.expectEqual(.setting_up, other.value.getTerminalState().phase);
    try f.owner.suspendSession(f.id);
    try other.drive(&second_ns, .active);
    try f.drive(&first_ns, .suspended);
    try f.owner.resumeSession(f.id);
    try f.drive(&first_ns, .active);
    try f.owner.beginSessionClose(f.id);
    try f.drive(&first_ns, .restored);
    try testing.expectEqual(.active, other.value.getTerminalState().phase);
    try f.owner.beginSessionClose(sibling);
    try other.drive(&second_ns, .restored);
    try testing.expectEqual(clocks, probe.clocks);
    try testing.expectEqual(@as(u32, 0), probe.sleeps);
    try testing.expectEqual(allocated, failing.allocated_bytes);
    try testing.expect(!failing.has_induced_failure);
}
