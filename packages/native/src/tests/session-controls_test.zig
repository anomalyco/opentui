const std = @import("std");
const testing = std.testing;
const session = @import("../session.zig");
const renderer = @import("../renderer.zig");
const ansi = @import("../ansi.zig");
const builtin = @import("builtin");

const transport: session.Options = .{
    .chunk_size = 4096,
    .chunk_count = 4,
    .span_capacity = 4,
    .control_capacity = 4096,
};

const Fixture = @import("session-terminal_test.zig").Fixture;
const utils = @import("../utils.zig");
const input_parser = @import("../input-parser.zig");

/// A valid OSC 7577 report unless values override its fields.
fn programResume(values: anytype) session.Control {
    var report: session.ProgramResume = .{ .token = "t", .pid = 1, .time = 1, .argv = &.{"run"} };
    inline for (@typeInfo(@TypeOf(values)).@"struct".field_names) |name| @field(report, name) = @field(values, name);
    return .{ .program_resume = report };
}

const windows = builtin.os.tag == .windows;

/// A 2048-byte report with pid 10, the longest every terminal accepts: 64 elements, the first an absolute command.
const resume_longest = argv: {
    var argv: [session.program_resume_argv_max][]const u8 = @splat("x");
    argv[0] = if (windows) "C:/" ++ @as([1223]u8, @splat('x')) else "/" ++ @as([1225]u8, @splat('x'));
    break :argv argv;
};

test "Session controls gate inactive phases and reject malformed or over-limit inputs" {
    const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    const unattached = try f.owner.createSession(transport);
    try testing.expectError(error.RendererNotAttached, (try f.owner.raw().getSession(unattached)).control(.{ .query_theme_colors = false }));
    const commands = [_]session.Control{
        .{ .capability_response = "\x1b[?0u" },
        .{ .title = "title" },
        .{ .mouse = .drag },
        .{ .kitty_keyboard_flags = 31 },
        .restore_modes,
        .{ .query_pixel_resolution = false },
        .{ .query_theme_colors = false },
        .reset_background,
        .{ .program_status = .{ .state = .working } },
        programResume(.{}),
    };
    for (commands) |command| try testing.expectError(error.TerminalInactive, f.value.control(command));
    try testing.expectError(error.InvalidOptions, f.value.control(.{ .program_status = .{ .state = .idle, .id = "a b" } }));
    var bytes: [8192]u8 = undefined;
    var now_ns: u64 = 0;
    try f.owner.setupSessionTerminal(f.id, .{});
    for (commands) |command| try testing.expectError(error.TerminalInactive, f.value.control(command));
    _ = try f.owner.pumpSession(f.id, now_ns, 1);
    const query = (try f.owner.readOutput(f.id, bytes[0..1])).?;
    const setting_up = f.cli.terminal;
    const queued = f.value.getStats();
    for (commands[1..]) |command| try testing.expectError(error.TerminalInactive, f.value.control(command));
    try testing.expectEqualDeep(setting_up, f.cli.terminal);
    try testing.expectEqualDeep(queued, f.value.getStats());
    try testing.expectEqualDeep(query, f.value.pending.?);
    try f.owner.completeOutput(f.id, query, .written);
    _ = try f.drain(&bytes);
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);

    const long_title: [session.title_bytes_max + 1]u8 = @splat('x');
    const long_response: [session.capability_response_bytes_max + 1]u8 = @splat('x');
    const segment = utils.repeat(u8, "s", session.program_status_id_segment_bytes_max);
    const long_text: [session.program_status_message_bytes_max + 1]u8 = @splat('m');
    const invalid = [_]session.Control{
        .{ .title = "nul\x00" },
        .{ .title = "\x1b]0;injected\x07" },
        .{ .title = "newline\n" },
        .{ .title = "\x7f" },
        .{ .title = "\xc2\x9b" },
        .{ .title = "\xff" },
        .{ .title = &long_title },
        .{ .kitty_keyboard_flags = 32 },
        .{ .kitty_keyboard_flags = 255 },
        // One report per rule: field combinations, id grammar and limits, app, then text.
        .{ .program_status = .{ .state = .working, .kind = .permission } },
        .{ .program_status = .{ .state = .idle, .kind = .auth } },
        .{ .program_status = .{ .state = .working, .progress = 101 } },
        .{ .program_status = .{ .state = .done, .progress = 0 } },
        .{ .program_status = .{ .state = .clear, .app = "app" } },
        .{ .program_status = .{ .state = .clear, .title = "title" } },
        .{ .program_status = .{ .state = .clear, .message = "message" } },
        .{ .program_status = .{ .state = .idle, .id = "/" } },
        .{ .program_status = .{ .state = .idle, .id = "a/" } },
        .{ .program_status = .{ .state = .idle, .id = "a//b" } },
        .{ .program_status = .{ .state = .idle, .id = "a:b" } },
        .{ .program_status = .{ .state = .idle, .id = segment ++ "s" } },
        .{ .program_status = .{ .state = .idle, .id = "a/b/c/d/e/f/g/h/i" } },
        .{ .program_status = .{ .state = .idle, .id = segment ++ "/" ++ segment ++ "/" ++ segment ++ "/" ++ segment ++ "/s" } },
        .{ .program_status = .{ .state = .idle, .app = "a/b" } },
        .{ .program_status = .{ .state = .idle, .app = "a=b" } },
        .{ .program_status = .{ .state = .idle, .app = segment ++ "s" } },
        .{ .program_status = .{ .state = .idle, .title = "line\nbreak" } },
        .{ .program_status = .{ .state = .idle, .title = long_text[0 .. session.program_status_title_bytes_max + 1] } },
        .{ .program_status = .{ .state = .idle, .message = "\x1b\\" } },
        .{ .program_status = .{ .state = .idle, .message = &long_text } },
        // OSC 7577: one report per rule, then the limits.
        programResume(.{ .argv = &.{} }),
        programResume(.{ .argv = &.{"./run.sh"} }),
        programResume(.{ .argv = &.{"-x"} }),
        programResume(.{ .argv = &.{""} }),
        programResume(.{ .cwd = "project" }),
        programResume(.{ .argv = &.{ "run", "a\nb" } }),
        programResume(.{ .argv = &.{ "run", "\xc2\x85" } }),
        programResume(.{ .argv = &@as([session.program_resume_argv_max + 1][]const u8, @splat("a")) }),
        programResume(.{ .argv = &resume_longest, .pid = 100 }),
        programResume(.{ .clear = true }),
        programResume(.{ .clear = true, .argv = &.{}, .cwd = if (windows) "C:\\code" else "/code" }),
        programResume(.{ .argv = &.{"C:run"} }),
        programResume(.{ .cwd = "\\code" }),
        programResume(.{ .cwd = "C:code" }),
        programResume(.{ .pid = 0 }),
        programResume(.{ .time = 0 }),
        programResume(.{ .token = "" }),
    };
    // One reply per rule: framing, DCS, OSC, APC, then each CSI form.
    const replies = [_][]const u8{
        &long_response,          "",                       "tmux",                        "\x1bOP",
        "\x1bP>|tmux 3.5a",      "\x1bP>|kitty\x00\x1b\\", "\x1bP>|\x1b\\",               "\x1bP>|term\xc3\xa9\x1b\\",
        "\x1bP1+r4d73=zz\x1b\\", "\x1bP1+rtmux\x1b\\",     "\x1bP2+r4d73\x1b\\",          "\x1bP1+r4d73=78=78\x1b\\",
        "\x1bP1+r4d7=78\x1b\\",  "\x1bP1+r=78\x1b\\",      "\x1b]1337;Capabilities=No",   "\x1b]11;rgb:0/0/0\x07",
        "\x1b_Gi=31337;OK\x07",  "\x1b_Gtmux;OK\x1b\\",    "\x1b_Gi=31337oops;OK\x1b\\",  "\x1b_Gi=1\x1b\\",
        "\x1b_G;OK\x1b\\",       "\x1b_Gi=1;\x1b\\",       "\x1b_Gi=4294967296;OK\x1b\\", "\x1b[?0u\x1b[?2004;2",
        "\x1b[?0uX",             "\x1b[5n",                "\x1b[?1004;5$y",              "\x1b[?11016;2$y",
        "\x1b[1016;2$y",         "\x1b[?1016;2y",          "\x1b[?1016;2;1$y",            "\x1b[?1049;2$y",
        "\x1b[?32u",             "\x1b[1u",                "\x1b[?1;2u",                  "\x1b[0;1R",
        "\x1b[65536;1R",         "\x1b[62c",
    };
    const before = f.snapshot();
    for (invalid) |command| {
        try testing.expectError(error.InvalidOptions, f.value.control(command));
        try testing.expectEqualDeep(before, f.snapshot());
    }
    for (replies) |reply| {
        try testing.expectError(error.InvalidOptions, f.value.control(.{ .capability_response = reply }));
        try testing.expectEqualDeep(before, f.snapshot());
    }
    // Absolute on POSIX only.
    for (if (windows) [_][]const u8{ "/code", "/C:/Users/me/code" } else [_][]const u8{}) |cwd| {
        try testing.expectError(error.InvalidOptions, f.value.control(programResume(.{ .cwd = cwd })));
        try testing.expectEqualDeep(before, f.snapshot());
    }
    try f.value.control(commands[0]);
    try testing.expect(f.cli.terminal.caps.kitty_keyboard);
}

test "Session controls preserve rejected drafts and leave restoration capacity untouched" {
    const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    var bytes: [3 * 4096]u8 = undefined;
    var now_ns: u64 = 0;
    try f.owner.setupSessionTerminal(f.id, .{ .mouse = false });
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    const reservation = f.value.output.control_sequence;
    // A button held before reporting turns on has an unreported release (issue 426).
    f.value.input.buttons_held = 1;
    try f.value.control(.{ .mouse = .drag });
    try testing.expect(f.cli.terminal.state.mouse and f.value.lifecycle.mouse and f.value.input.buttons_held == 0);
    try testing.expect(!f.value.lifecycle.mouse_movement);
    f.value.input.buttons_held = 1;
    try f.value.control(.{ .title = "t" });
    try testing.expectEqual(1, f.value.input.buttons_held);
    try testing.expectEqualDeep(reservation, f.value.output.control_sequence);
    _ = try f.drain(&bytes);
    const blocker: [3 * 4096]u8 = @splat('x');
    try f.owner.writeSession(f.id, &blocker);
    const ticket = (try f.owner.readOutput(f.id, bytes[0..1])).?;
    const before = f.snapshot();
    for ([_]session.Control{
        .{ .capability_response = "\x1b[7;9R\x1b[1;2R\x1b[1;3R\x1bP>|tmux 3.5a\x1b\\" },
        .{ .mouse = .motion },
        .{ .kitty_keyboard_flags = 31 },
        .{ .title = "rejected" },
        .restore_modes,
        .{ .query_pixel_resolution = false },
        .{ .query_theme_colors = false },
        .reset_background,
        .{ .program_status = .{ .state = .done } },
    }) |command| {
        try testing.expectError(error.NoSpace, f.value.control(command));
        try testing.expectEqualDeep(before, f.snapshot());
        try testing.expectEqualDeep(reservation, f.value.output.control_sequence);
        try testing.expectEqual(.unicode, f.cli.getNextBuffer().width_method);
    }
    try f.owner.beginSessionClose(f.id);
    try testing.expectError(error.SessionClosed, f.value.control(.{ .query_pixel_resolution = false }));
    try testing.expectEqual(.output_pending, (try f.owner.pumpSession(f.id, now_ns, 1)).status);
    try f.owner.completeOutput(f.id, ticket, .written);
    try testing.expectEqualStrings(blocker[1..], try f.drain(&bytes));
    const restored = try f.driveOutput(&now_ns, .restored, &bytes, 32);
    try testing.expect(std.mem.find(u8, restored, ansi.ANSI.disableSGRMouseMode) != null);
    try testing.expectEqual(.closed, f.value.state);
    try testing.expect(f.value.canDestroy());
}

test "Session controls bound input and output without allocation after attachment" {
    var failing = testing.FailingAllocator.init(testing.allocator, .{});
    const f = try Fixture.initWithOptions(failing.allocator(), testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    var bytes: [8192]u8 = undefined;
    var now_ns: u64 = 0;
    try f.owner.setupSessionTerminal(f.id, .{});
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    const allocated = failing.allocated_bytes;
    failing.fail_index = failing.alloc_index;
    failing.resize_fail_index = failing.resize_index;
    const title: [session.title_bytes_max]u8 = @splat('t');
    try f.value.control(.{ .title = &title });
    const maximum = try f.drain(&bytes);
    try testing.expectEqual(session.control_packet_bytes_max, maximum.len);
    try testing.expectEqualStrings(&title, maximum[4 .. maximum.len - 1]);
    try f.value.control(.{ .title = "\xc3\xb8" });
    try testing.expectEqualStrings("\x1b]0;\xc3\xb8\x07", try f.drain(&bytes));
    try f.value.control(.{ .title = "" });
    try testing.expectEqualStrings("\x1b]0;\x07", try f.drain(&bytes));
    // The first two reports are the OSC 7501 specification's own examples.
    for ([_]struct { session.ProgramStatus, []const u8 }{
        .{ .{ .state = .blocked, .kind = .permission, .app = "terraform", .message = "Apply 3 to add, 1 to change, 0 to destroy?" }, "\x1b]7501;state=blocked:kind=permission:app=terraform:msg=QXBwbHkgMyB0byBhZGQsIDEgdG8gY2hhbmdlLCAwIHRvIGRlc3Ryb3k/\x1b\\" },
        .{ .{ .state = .working, .id = "us-east", .progress = 40, .title = "US East", .message = "Pushing image" }, "\x1b]7501;state=working:id=us-east:progress=40:title=VVMgRWFzdA==:msg=UHVzaGluZyBpbWFnZQ==\x1b\\" },
        .{ .{ .state = .blocked, .id = "job", .kind = .auth, .progress = 0, .app = "app" }, "\x1b]7501;state=blocked:id=job:kind=auth:progress=0:app=app\x1b\\" },
        .{ .{ .state = .@"error", .id = "a/b-1/C_2.+/d/e/f/g/h", .message = "\xc3\xb8" }, "\x1b]7501;state=error:id=a/b-1/C_2.+/d/e/f/g/h:msg=w7g=\x1b\\" },
        .{ .{ .state = .clear, .id = "us-east" }, "\x1b]7501;state=clear:id=us-east\x1b\\" },
        .{ .{ .state = .clear }, "\x1b]7501;state=clear\x1b\\" },
    }) |case| {
        try f.value.control(.{ .program_status = case[0] });
        try testing.expectEqualStrings(case[1], try f.drain(&bytes));
    }
    // OSC 7577 rev 0.6's example reports and token. The third's POSIX cwd is relative on Windows, which gets a
    // drive path instead. Output never contains the token.
    const token = "dummy-token-replace-me";
    const cwd = if (builtin.os.tag == .windows)
        .{ "C:\\Users\\me\\code", "QzpcVXNlcnNcbWVcY29kZQ==:mac=19f1732b844b32e9a2723d95762aa79b24da39d45689ada3de9171374eceb8b9" }
    else
        .{ "/home/user/src/project", "L2hvbWUvdXNlci9zcmMvcHJvamVjdA==:mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1" };
    inline for (.{
        .{ session.ProgramResume{ .token = token, .pid = 74877, .time = 1795543200, .argv = &.{ "nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim" } }, "pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b" },
        .{ session.ProgramResume{ .token = token, .pid = 74877, .time = 1795543200, .clear = true }, "pid=74877:time=1795543200:clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93" },
        .{ session.ProgramResume{ .token = token, .pid = 74877, .time = 1795543200, .argv = &.{"lazygit"}, .cwd = cwd[0] }, "pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=" ++ cwd[1] },
        .{ session.ProgramResume{ .token = token, .pid = 90412, .time = 1795543200, .argv = &.{ "resume-wrap", "ssh", "devbox" } }, "pid=90412:time=1795543200:argv=cmVzdW1lLXdyYXA=,c3No,ZGV2Ym94:mac=e76149d0ba54a83570ffab0583867dacdfa23928ba9d18604f0badea88b62b65" },
    }) |case| {
        try f.value.control(.{ .program_resume = case[0] });
        const output = try f.drain(&bytes);
        try testing.expectEqualStrings("\x1b]7577;" ++ case[1] ++ "\x1b\\", output);
        try testing.expect(std.mem.find(u8, output, token) == null);
    }
    try f.value.control(programResume(.{ .argv = &resume_longest, .pid = 10 }));
    try testing.expectEqual(session.program_resume_bytes_max, (try f.drain(&bytes)).len);
    if (windows) {
        try f.value.control(programResume(.{ .cwd = "\\\\server\\share\\code" }));
        _ = try f.drain(&bytes);
    }
    const segment = utils.repeat(u8, "s", session.program_status_id_segment_bytes_max);
    try f.value.control(.{ .program_status = .{
        .state = .blocked,
        .id = segment ++ "/" ++ segment ++ "/" ++ segment ++ "/" ++ segment[3..],
        .kind = .permission,
        .progress = 100,
        .app = segment,
        .title = &@as([session.program_status_title_bytes_max]u8, @splat('t')),
        .message = &@as([session.program_status_message_bytes_max]u8, @splat('m')),
    } });
    // 3220 pins every protocol limit; the bound must match the longest report exactly.
    const longest = try f.drain(&bytes);
    try testing.expectEqual(@as(usize, 3220), longest.len);
    try testing.expectEqual(session.program_status_bytes_max, longest.len);
    var response: [session.capability_response_bytes_max]u8 = @splat('v');
    @memcpy(response[0.."\x1bP>|kitty ".len], "\x1bP>|kitty ");
    @memcpy(response[response.len - 2 ..], "\x1b\\");
    for ([_]session.Control{
        .{ .capability_response = &response },
        .{ .capability_response = "\x1bP1+r4d73=7878\x1b\\\x1b_Gi=31337;OK\x1b\\\x1b[?62;4c" },
        .{ .capability_response = "\x1bP0+r\x1b\\\x1bP1+r4d73\x1b\\\x1b[?c\x1b[?2026;0$y" },
        .{ .capability_response = "\x1b]99;i=opentui-notifications:p=?;p=title\x07\x1b]1337;Capabilities=No\x1b\\\x1b]7501;?:states=idle\x07" },
        .{ .mouse = .motion },
        .{ .kitty_keyboard_flags = 31 },
        .restore_modes,
    }) |command| {
        try f.value.control(command);
        try testing.expect((try f.drain(&bytes)).len <= session.control_packet_bytes_max);
    }
    try testing.expect(f.cli.terminal.caps.osc52 and f.cli.terminal.caps.kitty_graphics);
    try testing.expect(f.cli.terminal.caps.sixel and f.cli.terminal.caps.notifications);
    try testing.expect(f.cli.terminal.caps.program_status);
    // The sentinel appends one DA1 to the packet; without it the bytes are unchanged.
    for ([_]struct { session.Control, []const u8 }{
        .{ .{ .query_pixel_resolution = false }, ansi.ANSI.queryPixelSize },
        .{ .{ .query_pixel_resolution = true }, ansi.ANSI.queryPixelSize ++ ansi.ANSI.primaryDeviceAttrs },
        .{ .{ .query_theme_colors = false }, ansi.ANSI.oscThemeQueries },
        .{ .{ .query_theme_colors = true }, ansi.ANSI.oscThemeQueries ++ ansi.ANSI.primaryDeviceAttrs },
    }) |case| {
        try f.value.control(case[0]);
        try testing.expectEqualStrings(case[1], try f.drain(&bytes));
    }
    try f.owner.beginSessionClose(f.id);
    _ = try f.driveOutput(&now_ns, .restored, &bytes, 32);
    try testing.expectEqual(allocated, failing.allocated_bytes);
    try testing.expect(!failing.has_induced_failure);
}

test "Session clipboard rejects pressure and allocation failures without consuming restoration capacity" {
    var failing = testing.FailingAllocator.init(testing.allocator, .{});
    const f = try Fixture.initWithOptions(failing.allocator(), testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    var bytes: [16 * 1024]u8 = undefined;
    var now_ns: u64 = 0;
    try f.owner.setupSessionTerminal(f.id, .{});
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    const reservation = f.value.output.control_sequence;
    const before = f.cli.terminal;
    const blocker: [3 * 4096]u8 = @splat('x');
    try f.owner.writeSession(f.id, &blocker);
    const ticket = (try f.owner.readOutput(f.id, bytes[0..1])).?;
    const stats = f.value.getStats();
    const allocated = failing.allocated_bytes;
    failing.fail_index = failing.alloc_index;
    for ([_][]const u8{ "", "text", &blocker }) |payload| {
        try testing.expect(!try f.value.writeClipboard(.clipboard, payload));
        try testing.expectEqualDeep(stats, f.value.getStats());
        try testing.expectEqualDeep(ticket, f.value.pending.?);
        try testing.expectEqualDeep(before, f.cli.terminal);
        try testing.expectEqualDeep(reservation, f.value.output.control_sequence);
        try testing.expectEqual(@as(usize, 0), f.value.output.staged_bytes);
    }
    try testing.expect(!failing.has_induced_failure);
    try testing.expectError(error.NoSpace, f.value.control(.reset_background));
    try f.owner.completeOutput(f.id, ticket, .written);
    try testing.expectEqualStrings(blocker[1..], try f.drain(&bytes));
    try testing.expect(!try f.value.writeClipboard(.clipboard, &blocker));
    try testing.expect(!failing.has_induced_failure);
    try testing.expect(!try f.value.writeClipboard(.clipboard, "allocation fails"));
    try testing.expect(failing.has_induced_failure);
    try testing.expectEqual(@as(usize, 0), f.value.output.staged_bytes);
    try testing.expect(f.value.isDrained());
    try testing.expectEqual(allocated, failing.allocated_bytes);
    failing.fail_index = std.math.maxInt(usize);
    try testing.expect(try f.value.writeClipboard(.clipboard, "accepted"));
    const accepted = (try f.owner.readOutput(f.id, bytes[0..1])).?;
    try f.owner.beginSessionClose(f.id);
    try testing.expectError(error.SessionClosed, f.value.writeClipboard(.clipboard, "late"));
    try testing.expectError(error.SessionClosed, f.value.control(.reset_background));
    try f.owner.completeOutput(f.id, accepted, .written);
    try testing.expectEqualStrings("]52;c;YWNjZXB0ZWQ=\x1b\\", try f.drain(&bytes));
    _ = try f.driveOutput(&now_ns, .restored, &bytes, 32);
    try testing.expect(f.value.canDestroy());
}

test "Session clipboard rejects inactive phases and unsupported capability without output" {
    const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    var bytes: [8192]u8 = undefined;
    var now_ns: u64 = 0;
    try testing.expectError(error.TerminalInactive, f.value.writeClipboard(.clipboard, "before setup"));
    try testing.expectError(error.TerminalInactive, f.value.control(.reset_background));
    try f.owner.setupSessionTerminal(f.id, .{});
    try testing.expectError(error.TerminalInactive, f.value.writeClipboard(.clipboard, "during setup"));
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    f.cli.terminal.osc52_support = .unsupported;
    const stats = f.value.getStats();
    try testing.expect(!try f.value.writeClipboard(.clipboard, "unsupported"));
    try testing.expect(!try f.value.writeClipboard(.primary, ""));
    try testing.expectEqualDeep(stats, f.value.getStats());
    f.cli.terminal.osc52_support = .unknown;
    try testing.expect(try f.value.writeClipboard(.clipboard, "optimistic"));
    _ = try f.drain(&bytes);
    try f.owner.suspendSession(f.id);
    try testing.expectError(error.TerminalInactive, f.value.writeClipboard(.clipboard, "suspending"));
    _ = try f.driveOutput(&now_ns, .suspended, &bytes, 32);
    try testing.expectError(error.TerminalInactive, f.value.writeClipboard(.clipboard, "suspended"));
    try testing.expectError(error.TerminalInactive, f.value.control(.reset_background));
    try f.owner.resumeSession(f.id);
    try testing.expectError(error.TerminalInactive, f.value.writeClipboard(.clipboard, "resuming"));
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    try testing.expect(try f.value.writeClipboard(.clipboard, "pending"));
    const ticket = (try f.owner.readOutput(f.id, bytes[0..1])).?;
    try f.owner.completeOutput(f.id, ticket, .failed);
    try testing.expectError(error.SessionFailed, f.value.writeClipboard(.clipboard, "failed"));
    f.value.cancel();
    try testing.expectError(error.SessionCancelled, f.value.writeClipboard(.clipboard, "cancelled"));
    try testing.expect(f.value.canDestroy());
    try testing.expectEqual(@as(usize, 0), f.value.output.staged_bytes);
}

/// Whether a lone Escape waits without a deadline; the Escape is dropped again.
fn escapeHeld(f: Fixture, now_ns: u64) !bool {
    var events: [input_parser.events_per_byte_max]input_parser.Event = undefined;
    var payload: [input_parser.payload_per_byte_max]u8 = undefined;
    var sink: input_parser.Sink = .{ .events = &events, .payload = &payload };
    const feed = try f.value.feedInput("\x1b", now_ns, &sink);
    try f.value.resetInput(false);
    return feed.deadline_ns == null;
}

test "Session input has no Escape timeout only while the current Kitty push is confirmed" {
    const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    var now_ns: u64 = 0;
    var bytes: [8192]u8 = undefined;
    const confirm: session.Control = .{ .capability_response = "\x1b[?5u" };
    try f.owner.setupSessionTerminal(f.id, .{ .reply_sentinel = true });
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    try f.value.control(.{ .capability_response = "\x1b[?0u" });
    _ = try f.drain(&bytes);
    try testing.expect(!try escapeHeld(f, now_ns));
    try f.value.control(confirm);
    _ = try f.drain(&bytes);
    try testing.expect(try escapeHeld(f, now_ns));
    // A screen switch pops and pushes again.
    try f.value.setScreen(!f.cli.useAlternateScreen, 4, 2, "");
    _ = try f.drain(&bytes);
    try testing.expect(!try escapeHeld(f, now_ns));
    try f.value.control(confirm);
    _ = try f.drain(&bytes);
    try testing.expect(try escapeHeld(f, now_ns));
    // Suspension pops; resume pushes in its enable step.
    try f.owner.suspendSession(f.id);
    _ = try f.driveOutput(&now_ns, .suspended, &bytes, 32);
    try testing.expect(!try escapeHeld(f, now_ns));
    try f.owner.resumeSession(f.id);
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    try testing.expect(!try escapeHeld(f, now_ns));
    try f.value.control(confirm);
    _ = try f.drain(&bytes);
    try testing.expect(try escapeHeld(f, now_ns));
    // A split reply to the current push's query is held and, forwarded whole, pops that push's entry. A reply cut
    // short by a typed key is not forwarded: its entry stays, so nothing confirms until a later reply lines up.
    const terminal = &f.cli.terminal;
    // A query answered without confirmation (`?0u`: the push did not apply) holds nothing: a cut `CSI ?` times out.
    try f.value.control(.restore_modes);
    try f.value.control(.{ .capability_response = "\x1b[?0u" });
    _ = try f.drain(&bytes);
    try testing.expect(!terminal.kittyQueryOutstanding() and !terminal.state.kitty_confirmed);
    {
        var events: [8]input_parser.Event = undefined;
        var payload: [input_parser.payload_per_byte_max]u8 = undefined;
        var sink: input_parser.Sink = .{ .events = &events, .payload = &payload };
        now_ns += 25 * std.time.ns_per_ms;
        _ = try f.value.feedInput("\x1b[?5", now_ns, &sink);
        now_ns += 25 * std.time.ns_per_ms;
        _ = try f.value.feedInput("", now_ns, &sink);
        try testing.expectEqual(@as(u32, 1), sink.count);
    }
    for ([_]struct { []const []const u8, bool }{
        .{ &.{ "\x1b[?5", "u" }, true },
        .{ &.{ "\x1b", "[?5u" }, true },
        .{ &.{ "\x1b[?5", "j" }, false },
    }) |case| {
        try f.value.control(.restore_modes);
        _ = try f.drain(&bytes);
        try testing.expect(terminal.kittyQueryOutstanding() and terminal.state.kitty_query_count == 1);
        var events: [8]input_parser.Event = undefined;
        var payload: [input_parser.payload_per_byte_max]u8 = undefined;
        var reply: ?[]const u8 = null;
        for (case[0]) |chunk| {
            now_ns += 25 * std.time.ns_per_ms;
            var sink: input_parser.Sink = .{ .events = &events, .payload = &payload };
            _ = try f.value.feedInput(chunk, now_ns, &sink);
            for (events[0..sink.count]) |event| {
                if (event.kind == @backingInt(input_parser.Kind.reply) and event.flags & input_parser.flags.reply_fragment == 0)
                    reply = sink.raw(event);
            }
            now_ns += 25 * std.time.ns_per_ms;
            _ = try f.value.feedInput("", now_ns, &sink);
        }
        if (reply) |bytes_reply| try f.value.control(.{ .capability_response = bytes_reply });
        _ = try f.drain(&bytes);
        try testing.expectEqual(case[1], reply != null);
        try testing.expectEqual(@as(u8, @intFromBool(!case[1])), terminal.state.kitty_query_count);
        try testing.expectEqual(case[1], terminal.state.kitty_confirmed);
        if (!case[1]) break;
    }
    // Behind the stale entry, the next push's query is the newest, so its reply may still be held.
    try f.value.control(.restore_modes);
    _ = try f.drain(&bytes);
    try testing.expect(terminal.kittyQueryOutstanding() and terminal.state.kitty_query_count == 2);
    // Clock mode holds nothing, even for a query sent before the miss.
    try f.value.control(.end_reply_sentinel);
    try testing.expect(!terminal.kittyQueryOutstanding());
}

test "Session side channels ignore a pending split transition that terminal starts wait for" {
    const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    var now_ns: u64 = 0;
    var bytes: [8192]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{});
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    // The next split frame applies the transition atomically; side channels never move the cursor.
    const transition: renderer.SplitFooterTransition = .{ .mode = .clear_stale_rows, .source_height = 1, .target_height = 1 };
    _ = try f.value.splitControl(.{ .transition = transition });
    try f.value.control(.{ .capability_response = "\x1b[?1016;2$y" });
    try testing.expect(try f.value.writeClipboard(.clipboard, "copied"));
    _ = try f.value.triggerNotification("done", null);
    try testing.expectEqualDeep(transition, f.cli.pendingSplitFooterTransition);
    _ = try f.drain(&bytes);
    try f.owner.suspendSession(f.id);
    _ = try f.driveOutput(&now_ns, .suspended, &bytes, 32);
    try testing.expectError(error.SplitRenderPending, f.owner.resumeSession(f.id));
    _ = try f.value.splitControl(.clear_transition);
    try f.owner.resumeSession(f.id);
}

test "Session enables focus tracking after late tmux detection without passthrough probes" {
    const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    var now_ns: u64 = 0;
    var bytes: [8192]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{});
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);

    // tmux before 3.6 answers XTVERSION but not DECRQM.
    try f.value.control(.{ .capability_response = "\x1bP>|tmux 3.5a\x1b\\" });
    const output = try f.driveOutput(&now_ns, .active, &bytes, 32);
    try testing.expect(std.mem.find(u8, output, ansi.ANSI.focusSet) != null);
    try testing.expect(std.mem.find(u8, output, ansi.ANSI.tmuxDcsStart) == null);
}

test "Session Kitty image transport is readable before setup and probes only while active" {
    const f = try Fixture.initWithOptions(testing.allocator, testing.io, 4, 2, transport, .{ .object_capacity = 2 });
    defer f.deinit();
    try testing.expectError(error.InvalidOptions, f.value.setKittyImageTransport(3));
    try f.value.setKittyImageTransport(2);
    try testing.expectEqual(.file, f.cli.kittyTransport.mode);
    try testing.expectEqual(.disabled, f.cli.kittyTransport.file_state);
    try f.value.startKittyFileProbe();
    try testing.expectEqual(.disabled, f.cli.kittyTransport.file_state);

    var now_ns: u64 = 0;
    var bytes: [16 * 1024]u8 = undefined;
    try f.owner.setupSessionTerminal(f.id, .{});
    _ = try f.driveOutput(&now_ns, .active, &bytes, 32);
    // The terminal never sees a probe that output cannot admit, so it must not wait for replies.
    const blocker: [3 * 4096]u8 = @splat('x');
    try f.owner.writeSession(f.id, &blocker);
    const queued = f.value.getStats();
    try f.value.startKittyFileProbe();
    try testing.expectEqualDeep(queued, f.value.getStats());
    try testing.expectEqual(@as(u32, 0), f.cli.kittyTransport.pendingCount());
    try testing.expectEqual(if (builtin.os.tag == .windows) .unsupported else .disabled, f.cli.kittyTransport.file_state);
    _ = try f.drain(&bytes);
    try f.value.startKittyFileProbe();
    if (builtin.os.tag == .windows) {
        try testing.expectEqual(.unsupported, f.cli.kittyTransport.file_state);
    } else {
        try testing.expectEqual(.probing, f.cli.kittyTransport.file_state);
    }
    try f.value.cancelKittyImageTransport(false);
    // Polling after the cancel keeps Windows reporting its unsupported file transport.
    if (builtin.os.tag == .windows) {
        try testing.expectEqual(.unsupported, f.cli.kittyTransport.file_state);
    } else {
        try testing.expectEqual(.cancelled, f.cli.kittyTransport.file_state);
    }
    try testing.expectEqual(@as(u32, 0), f.value.processKittyImageReply("not-a-reply"));
}
