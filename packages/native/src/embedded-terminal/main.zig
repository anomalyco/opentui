const std = @import("std");
const buffer = @import("../buffer.zig");
const compositor = @import("compositor.zig");
const ghostty = @import("ghostty.zig");
const color = @import("../ghostty-vt.zig").vt.color;
const log = @import("../logger.zig");

pub const Error = error{
    InvalidValue,
    ProcessingFailed,
    ResponseOverflow,
} || compositor.Error;

pub const Cursor = struct {
    x: u16 = 0,
    y: u16 = 0,
    has_value: bool = false,
    visible: bool = false,
    blinking: bool = false,
    wide_tail: bool = false,
    style: u8 = 1,
    color: ?struct { r: u8, g: u8, b: u8 } = null,
};

pub const SelectionPoint = struct { x: u16, y: i32 };

/// `offset` counts rows from the viewport's bottom up to the live screen's bottom.
pub const Scrollbar = struct { offset: u32 = 0, total: u32 = 0, visible: u32 = 0 };

pub const Options = struct {
    cols: u16,
    rows: u16,
    max_scrollback: usize = 10_000,
    logger: ?*const log.Logger = null,
};

const abi = @import("context_abi_c");

pub const response_limit = abi.OT_EMBEDDED_TERMINAL_RESPONSE_BYTES_MAX;

fn unpackDefaultColor(packed_color: u32) Error!?color.RGB {
    if (packed_color == abi.OT_EMBEDDED_TERMINAL_DEFAULT_COLOR) return null;
    if (packed_color > 0xffffff) return error.InvalidValue;
    return .{
        .r = @truncate(packed_color >> 16),
        .g = @truncate(packed_color >> 8),
        .b = @truncate(packed_color),
    };
}

const StreamHandler = struct {
    base: ghostty.TerminalStream.Handler,

    pub fn vt(self: *StreamHandler, comptime action: ghostty.StreamAction.Tag, value: ghostty.StreamAction.Value(action)) void {
        // The embedding controller owns the viewport; DECCOLM must not resize it.
        if (action == .set_mode or action == .reset_mode or action == .restore_mode) {
            if (value.mode == .@"132_column") return;
        }
        // Ghostty answers and stores Kitty drag and drop commands without a drop effect; OpenTUI has none.
        if (action == .kitty_dnd) return;
        self.base.vt(action, value);
    }

    pub fn deinit(self: *StreamHandler) void {
        self.base.deinit();
    }
};

pub const EmbeddedTerminal = struct {
    allocator: std.mem.Allocator,
    logger: ?*const log.Logger,
    terminal: ghostty.Terminal,
    stream: ghostty.Stream(StreamHandler),
    render_state: ghostty.RenderState = .empty,
    cols: u16,
    rows: u16,
    responses: std.ArrayListUnmanaged(u8) = .empty,
    response_error: ?Error = null,
    mouse_last_cell: ?ghostty.Coordinate = null,
    force_redraw: bool = true,
    transparent_background: bool = false,

    pub fn init(io: std.Io, allocator: std.mem.Allocator, options: Options) Error!*EmbeddedTerminal {
        if (options.cols == 0 or options.rows == 0) return error.InvalidValue;

        const self = try allocator.create(EmbeddedTerminal);
        errdefer allocator.destroy(self);

        self.* = .{
            .allocator = allocator,
            .logger = options.logger,
            .terminal = try .init(io, allocator, .{
                .cols = options.cols,
                .rows = options.rows,
                .max_scrollback_bytes = options.max_scrollback,
                // Ghostty answers OSC 10/11 and renders one-sided changes only when both defaults are set.
                .colors = .{
                    .background = .init(ghostty.RenderState.empty.colors.background),
                    .foreground = .init(ghostty.RenderState.empty.colors.foreground),
                    .cursor = .unset,
                    .palette = .default,
                },
            }),
            .stream = undefined,
            .cols = options.cols,
            .rows = options.rows,
        };
        errdefer self.terminal.deinit(allocator);

        var handler = self.terminal.vtHandler();
        handler.effects.write_pty = &writePty;
        handler.effects.device_attributes = &deviceAttributes;
        self.stream = .init(.{ .allocator = allocator, .handler = .{ .base = handler } });
        return self;
    }

    pub fn deinit(self: *EmbeddedTerminal) void {
        const allocator = self.allocator;
        self.stream.deinit();
        self.render_state.deinit(allocator);
        self.terminal.deinit(allocator);
        self.responses.deinit(allocator);
        allocator.destroy(self);
    }

    pub fn write(self: *EmbeddedTerminal, bytes: []const u8) Error!void {
        self.stream.handler.base.semantic_failure = false;
        self.stream.nextSlice(bytes);
        if (self.stream.handler.base.semantic_failure) {
            if (self.logger) |logger| logger.logMessage(.err, "Embedded terminal could not process input", .{});
            return error.ProcessingFailed;
        }
    }

    pub fn resize(self: *EmbeddedTerminal, cols: u16, rows: u16) Error!void {
        if (cols == 0 or rows == 0) return error.InvalidValue;
        self.stream.handler.base.resize(.{ .cols = cols, .rows = rows }) catch |err| switch (err) {
            error.InvalidValue => return error.InvalidValue,
            error.OutOfMemory => return error.OutOfMemory,
        };
        self.cols = cols;
        self.rows = rows;
        self.mouse_last_cell = null;
    }

    pub fn scroll(self: *EmbeddedTerminal, delta: i32) void {
        self.terminal.scrollViewport(.{ .delta = delta });
    }

    /// The active screen's viewport. Output, resizes, and screen switches move it too.
    pub fn scrollbar(self: *EmbeddedTerminal) Scrollbar {
        const bar = self.terminal.screens.active.pages.scrollbar();
        return .{ .offset = @intCast(bar.total - bar.offset - bar.len), .total = @intCast(bar.total), .visible = @intCast(bar.len) };
    }

    /// Rows count from the viewport's top and may lie outside it, negative above, so an end scrolled out of view
    /// keeps its text. Rows past the screen's first or last row select on that row.
    pub fn setSelection(self: *EmbeddedTerminal, start: SelectionPoint, end: SelectionPoint) Error!void {
        const pages = &self.terminal.screens.active.pages;
        const top = pages.pin(.{ .viewport = .{} }) orelse return error.InvalidValue;
        var pins = [2]@TypeOf(top){ top, top };
        for (&pins, [2]SelectionPoint{ start, end }) |*pin, point| {
            pin.* = if (point.y < 0)
                top.up(@abs(point.y)) orelse pages.getTopLeft(.screen)
            else
                top.down(@intCast(point.y)) orelse pages.getBottomRight(.screen) orelse return error.InvalidValue;
            if (point.x >= pin.node.cols()) return error.InvalidValue;
            pin.x = point.x;
        }
        try self.terminal.screens.active.select(ghostty.Selection.init(pins[0], pins[1], false));
    }

    pub fn clearSelection(self: *EmbeddedTerminal) void {
        self.terminal.screens.active.clearSelection();
    }

    pub fn selectedText(self: *EmbeddedTerminal) Error![:0]const u8 {
        const screen = self.terminal.screens.active;
        const selection = screen.selection orelse return try self.allocator.dupeSentinel(u8, "", 0);
        return try screen.selectionString(self.allocator, .{ .sel = selection });
    }

    pub fn freeSelectedText(self: *EmbeddedTerminal, text: [:0]const u8) void {
        self.allocator.free(text);
    }

    pub fn invalidate(self: *EmbeddedTerminal) void {
        self.force_redraw = true;
    }

    pub fn setDefaultColors(self: *EmbeddedTerminal, palette: []const u32, foreground: u32, background: u32) Error!void {
        var defaults = color.default;
        if (palette.len > defaults.len) return error.InvalidValue;
        for (palette, 0..) |packed_color, index| {
            if (try unpackDefaultColor(packed_color)) |rgb| defaults[index] = rgb;
        }
        const fg = try unpackDefaultColor(foreground) orelse ghostty.RenderState.empty.colors.foreground;
        const bg = try unpackDefaultColor(background) orelse ghostty.RenderState.empty.colors.background;

        const colors = &self.terminal.colors;
        try colors.palette.changeDefault(self.allocator, defaults);
        colors.foreground.default = fg;
        colors.background.default = bg;
        self.terminal.flags.dirty.palette = true;
    }

    pub fn setTransparentBackground(self: *EmbeddedTerminal, transparent: bool) void {
        self.transparent_background = transparent;
        self.force_redraw = true;
    }

    pub fn compose(self: *EmbeddedTerminal, target: *buffer.OptimizedBuffer, x: i32, y: i32) Error!void {
        try self.composeInternal(target, x, y, false, std.math.maxInt(u32));
    }

    /// Draw into retained draft storage, using the caller's cell budget for both viewports.
    /// Dimension rejection preserves the target; later errors can leave partial rows.
    /// Clear or discard failed drafts. Every error forces a full redraw on the next compose.
    /// Invalidate explicitly when changing targets/origins or clearing a successful draft.
    pub fn composeChecked(self: *EmbeddedTerminal, target: *buffer.OptimizedBuffer, x: i32, y: i32, cells_max: u32) Error!void {
        try self.composeInternal(target, x, y, true, cells_max);
    }

    fn composeInternal(self: *EmbeddedTerminal, target: *buffer.OptimizedBuffer, x: i32, y: i32, comptime checked: bool, cells_max: u32) Error!void {
        errdefer self.force_redraw = true;
        if (checked) {
            try target.checkImageResources();
            const pages = &self.terminal.screens.active.pages;
            const source_cells = @as(u32, pages.cols) * pages.rows;
            const target_cells = std.math.mul(u32, target.width, target.height) catch return error.InvalidDimensions;
            if (source_cells == 0 or source_cells > cells_max or
                target.width == 0 or target.height == 0 or target_cells > cells_max or
                target.width > std.math.maxInt(i32) or target.height > std.math.maxInt(i32))
            {
                return error.InvalidDimensions;
            }
        }
        const fg, const bg = .{ self.render_state.colors.foreground, self.render_state.colors.background };
        self.render_state.update(self.allocator, &self.terminal) catch |err| {
            self.render_state.deinit(self.allocator);
            self.render_state = .empty;
            return err;
        };
        // Ghostty does not dirty rows when OSC 10/11/110/111 or reverse video change the default colors.
        const colors = &self.render_state.colors;
        if (self.force_redraw or !std.meta.eql(fg, colors.foreground) or !std.meta.eql(bg, colors.background)) self.render_state.dirty = .full;
        try compositor.compose(self.allocator, &self.render_state, target, x, y, self.transparent_background, checked);
        self.force_redraw = false;
    }

    pub fn cursor(self: *EmbeddedTerminal) Cursor {
        const state = self.render_state.cursor;
        const viewport = state.viewport orelse return .{ .visible = state.visible };
        const cursor_color = self.render_state.colors.cursor orelse self.render_state.colors.foreground;
        return .{
            .x = viewport.x,
            .y = viewport.y,
            .has_value = true,
            .visible = state.visible,
            .blinking = state.blinking,
            .wide_tail = viewport.wide_tail,
            .style = switch (state.visual_style) {
                .bar => abi.OT_EMBEDDED_TERMINAL_CURSOR_BAR,
                .block => abi.OT_EMBEDDED_TERMINAL_CURSOR_BLOCK,
                .underline => abi.OT_EMBEDDED_TERMINAL_CURSOR_UNDERLINE,
                .block_hollow => abi.OT_EMBEDDED_TERMINAL_CURSOR_BLOCK_HOLLOW,
            },
            .color = .{ .r = cursor_color.r, .g = cursor_color.g, .b = cursor_color.b },
        };
    }

    pub fn encodeKey(self: *EmbeddedTerminal, key: ghostty.Key) Error![]u8 {
        var output: std.Io.Writer.Allocating = .init(self.allocator);
        errdefer output.deinit();
        var options: ghostty.KeyEncodeOptions = .fromTerminal(&self.terminal);
        // The host terminal has already applied its Option setting, so an Alt bit here means Alt.
        options.macos_option_as_alt = .true;
        ghostty.encodeKey(&output.writer, key.event(), options) catch return error.OutOfMemory;
        return output.toOwnedSlice();
    }

    pub fn encodeMouse(self: *EmbeddedTerminal, mouse: ghostty.Mouse) Error![]u8 {
        if (!std.math.isFinite(mouse.x) or !std.math.isFinite(mouse.y)) return error.InvalidOptions;
        const MouseSize = @FieldType(ghostty.MouseEncodeOptions, "size");
        const size: MouseSize = .{
            .screen = .{ .width = self.cols, .height = self.rows },
            .cell = .{ .width = 1, .height = 1 },
            .padding = .{},
        };
        var options = ghostty.MouseEncodeOptions.fromTerminal(&self.terminal, size);
        // OpenTUI receives terminal-cell coordinates, not physical pixels.
        if (options.format == .sgr_pixels) return self.allocator.alloc(u8, 0);
        options.any_button_pressed = mouse.any_button_pressed;
        options.last_cell = &self.mouse_last_cell;

        var event = mouse.event();
        // Keep an outside sentinel for reporting policy, but bound Ghostty's pre-clamp u16 conversion.
        event.pos.x = std.math.clamp(event.pos.x, -1, @as(f32, @floatFromInt(self.cols)) + 0.5);
        event.pos.y = std.math.clamp(event.pos.y, -1, @as(f32, @floatFromInt(self.rows)) + 0.5);
        if (options.format == .utf8) {
            const column: u32 = @intFromFloat(std.math.clamp(event.pos.x, 0, @as(f32, @floatFromInt(self.cols - 1))));
            const row: u32 = @intFromFloat(std.math.clamp(event.pos.y, 0, @as(f32, @floatFromInt(self.rows - 1))));
            // The UTF-8 encoder assumes scalar coordinates and adds the row offset in u16.
            for ([_]u32{ column + 33, row + 33 }) |codepoint| {
                if (codepoint >= 0xd800 and codepoint <= 0xdfff) return error.InvalidOptions;
            }
            if (row > std.math.maxInt(u16) - 33) return error.InvalidOptions;
        }
        var output: std.Io.Writer.Allocating = .init(self.allocator);
        errdefer output.deinit();
        ghostty.encodeMouse(&output.writer, event, options) catch return error.OutOfMemory;
        return output.toOwnedSlice();
    }

    pub fn encodePaste(self: *EmbeddedTerminal, input: []const u8) Error![]u8 {
        const copy = try self.allocator.dupe(u8, input);
        defer self.allocator.free(copy);
        const parts = ghostty.encodePaste(copy, .fromTerminal(&self.terminal));

        var output: std.Io.Writer.Allocating = .init(self.allocator);
        errdefer output.deinit();
        for (parts) |part| output.writer.writeAll(part) catch return error.OutOfMemory;
        return output.toOwnedSlice();
    }

    pub fn encodeFocus(self: *EmbeddedTerminal, focused: bool) Error![]u8 {
        if (!self.terminal.modes.get(.focus_event)) return self.allocator.alloc(u8, 0);

        var output: std.Io.Writer.Allocating = .init(self.allocator);
        errdefer output.deinit();
        ghostty.encodeFocus(&output.writer, if (focused) .gained else .lost) catch return error.OutOfMemory;
        return output.toOwnedSlice();
    }

    pub fn freeEncoded(self: *EmbeddedTerminal, bytes: []u8) void {
        self.allocator.free(bytes);
    }

    pub fn drainResponses(self: *EmbeddedTerminal, output: []u8) Error!usize {
        if (self.response_error) |err| {
            self.response_error = null;
            return err;
        }
        const count = @min(output.len, self.responses.items.len);
        @memcpy(output[0..count], self.responses.items[0..count]);
        std.mem.copyForwards(u8, self.responses.items[0 .. self.responses.items.len - count], self.responses.items[count..]);
        self.responses.items.len -= count;
        return count;
    }

    fn writePty(handler: *ghostty.TerminalStream.Handler, data: []const u8) void {
        const self: *EmbeddedTerminal = @fieldParentPtr("terminal", handler.terminal);
        if (self.response_error != null) return;
        if (data.len > response_limit - @min(self.responses.items.len, response_limit)) {
            self.response_error = error.ResponseOverflow;
            return;
        }
        self.responses.appendSlice(self.allocator, data) catch {
            self.response_error = error.OutOfMemory;
        };
    }

    fn deviceAttributes(_: *ghostty.TerminalStream.Handler) ghostty.DeviceAttributes {
        return .{};
    }
};
