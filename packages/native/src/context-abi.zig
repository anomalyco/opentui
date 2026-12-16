const std = @import("std");
const builtin = @import("builtin");
const build_options = @import("build_options");
const c = @import("context_abi_c");
const Context = @import("context.zig").Context;
const BufferDraw = @import("context.zig").BufferDraw;
const ObjectHandle = @import("context-handles.zig").Handle;
const ObjectKind = @import("context-handles.zig").Kind;
const scene = @import("scene.zig");
const scene_record = @import("scene-record.zig");
const highlight_layers = @import("highlight-layers.zig");

const editor_transport = @import("context-editor-abi.zig");
const text_transport = @import("context-text-abi.zig");
const unicode_transport = @import("context-unicode-abi.zig");
const terminal_transport = @import("context-terminal-abi.zig");
const input_transport = @import("context-input-abi.zig");
const output_transport = @import("context-output-abi.zig");
const image_transport = @import("context-image-abi.zig");
const video_transport = @import("context-video-abi.zig");
const audio_transport = @import("context-audio-abi.zig");
const clipboard_transport = @import("clipboard-abi.zig");
const markdown_transport = @import("context-markdown-abi.zig");
const utils = @import("utils.zig");

/// Each C Context owns a private allocator. Test builds back it with
/// std.testing.allocator and enable safety, so a test that leaks Context memory fails.
pub const ContextHandle = struct {
    gpa: std.heap.DebugAllocator(.{
        .enable_memory_limit = build_options.gpa_safe_stats,
        .safety = build_options.gpa_safe_stats or builtin.is_test,
        .backing_allocator_zeroes = !builtin.is_test,
    }),
    io_threaded: std.Io.Threaded,
    core: *Context,
    owner_thread: std.Thread.Id,
    last_error: c.ot_status = c.OT_OK,
    edit_event_callback: c.ot_edit_event_callback = null,
};

pub fn ot_context_abi_version() callconv(.c) u32 {
    return c.OT_CONTEXT_ABI_VERSION;
}

pub fn ot_context_create(
    options_ptr: ?*const c.ot_context_options,
    out_context_ptr: ?*?*ContextHandle,
) callconv(.c) c.ot_status {
    const backing = if (builtin.is_test) std.testing.allocator else std.heap.page_allocator;
    return createContext(options_ptr, out_context_ptr, backing);
}

fn createContext(
    options_ptr: ?*const c.ot_context_options,
    out_context_ptr: ?*?*ContextHandle,
    backing_allocator: std.mem.Allocator,
) c.ot_status {
    const out_context = out_context_ptr orelse return c.OT_INVALID_ARGUMENT;
    out_context.* = null;
    const options = options_ptr orelse return c.OT_INVALID_ARGUMENT;
    if (options.struct_size != @sizeOf(c.ot_context_options)) return c.OT_INVALID_ARGUMENT;
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return c.OT_UNSUPPORTED_VERSION;
    if (options.flags != 0) return c.OT_INVALID_ARGUMENT;
    if (options.object_capacity == 0 or options.render_cells_max == 0) return c.OT_INVALID_ARGUMENT;
    for (options.reserved) |reserved| {
        if (reserved != 0) return c.OT_INVALID_ARGUMENT;
    }

    const handle = std.heap.c_allocator.create(ContextHandle) catch return c.OT_OUT_OF_MEMORY;
    handle.* = .{
        // Keep allocator and I/O userdata at stable addresses without installing
        // process-wide signal handlers or borrowing legacy global state.
        .gpa = .init,
        .io_threaded = .init_single_threaded,
        .core = undefined,
        .owner_thread = std.Thread.getCurrentId(),
    };
    handle.gpa.backing_allocator = backing_allocator;
    handle.core = Context.init(contextAllocator(handle.gpa.allocator(), builtin.mode, builtin.is_test, build_options.gpa_safe_stats), handle.io_threaded.io(), .{
        .object_capacity = options.object_capacity,
        .render_cells_max = options.render_cells_max,
    }) catch |err| {
        handle.io_threaded.deinit();
        _ = handle.gpa.deinit();
        std.heap.c_allocator.destroy(handle);
        return switch (err) {
            error.OutOfMemory => c.OT_OUT_OF_MEMORY,
            else => c.OT_INTERNAL_ERROR,
        };
    };
    out_context.* = handle;
    return c.OT_OK;
}

/// DebugAllocator never reuses a freed slot, so release builds use libc; tests keep its leak checks.
fn contextAllocator(gpa: std.mem.Allocator, mode: std.lang.Optimize, is_test: bool, safe_stats: bool) std.mem.Allocator {
    return if (is_test or safe_stats or mode == .debug) gpa else std.heap.c_allocator;
}

pub fn ot_context_destroy(context: ?*ContextHandle) callconv(.c) c.ot_status {
    const handle = context orelse return c.OT_INVALID_ARGUMENT;
    if (handle.owner_thread != std.Thread.getCurrentId()) return c.OT_WRONG_THREAD;
    handle.core.deinit() catch {
        handle.last_error = c.OT_CONTEXT_BUSY;
        return handle.last_error;
    };
    handle.io_threaded.deinit();
    // Safety builds log each leak, which fails the test that leaked.
    _ = handle.gpa.deinit();
    std.heap.c_allocator.destroy(handle);
    return c.OT_OK;
}

pub fn ot_context_get_last_error(
    context: ?*ContextHandle,
    out_error_ptr: ?*c.ot_context_error,
) callconv(.c) c.ot_status {
    const handle = context orelse return c.OT_INVALID_ARGUMENT;
    if (handle.owner_thread != std.Thread.getCurrentId()) return c.OT_WRONG_THREAD;
    const out_error = out_error_ptr orelse {
        handle.last_error = c.OT_INVALID_ARGUMENT;
        return handle.last_error;
    };
    if (out_error.struct_size != @sizeOf(c.ot_context_error)) {
        handle.last_error = c.OT_INVALID_ARGUMENT;
        return handle.last_error;
    }
    if (out_error.abi_version != c.OT_CONTEXT_ABI_VERSION) {
        handle.last_error = c.OT_UNSUPPORTED_VERSION;
        return handle.last_error;
    }
    out_error.* = .{
        .struct_size = @sizeOf(c.ot_context_error),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .status = handle.last_error,
        .reserved = 0,
    };
    return c.OT_OK;
}

pub fn ot_context_drain_diagnostics(
    context: ?*ContextHandle,
    records: ?[*]c.ot_diagnostic,
    capacity: u32,
    out_drain_ptr: ?*c.ot_diagnostic_drain,
) callconv(.c) c.ot_status {
    const handle = context orelse return c.OT_INVALID_ARGUMENT;
    if (handle.owner_thread != std.Thread.getCurrentId()) return c.OT_WRONG_THREAD;
    const status: c.ot_status = invalid: {
        if (handle.core.mutating or handle.core.closing) break :invalid c.OT_CONTEXT_BUSY;
        const out = out_drain_ptr orelse break :invalid c.OT_INVALID_ARGUMENT;
        if (out.struct_size != @sizeOf(c.ot_diagnostic_drain)) break :invalid c.OT_INVALID_ARGUMENT;
        if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) break :invalid c.OT_UNSUPPORTED_VERSION;
        if (capacity != 0 and records == null) break :invalid c.OT_INVALID_ARGUMENT;
        break :invalid c.OT_OK;
    };
    if (status != c.OT_OK) {
        handle.last_error = status;
        return status;
    }

    // Copy straight from queue slots; a caller can loop with one buffer until remaining is 0.
    const queue = &handle.core.diagnostics;
    const count = @min(capacity, queue.count);
    for (0..count) |index| {
        const record = queue.pop().?;
        records.?[index] = .{
            .level = @backingInt(record.level),
            .message_len = record.message_len,
            .flags = if (record.truncated) c.OT_DIAGNOSTIC_TRUNCATED else 0,
            .reserved = 0,
            .message = record.message,
        };
    }
    out_drain_ptr.?.* = .{
        .struct_size = @sizeOf(c.ot_diagnostic_drain),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .count = count,
        .remaining = queue.count,
        .dropped = queue.dropped_count,
    };
    return c.OT_OK;
}

pub fn ot_context_get_link_url(
    context: ?*ContextHandle,
    link_id: u32,
    bytes: ?[*]u8,
    capacity: u32,
    out: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    if (out == null or (capacity != 0 and bytes == null)) return sessionError(owner, error.InvalidOptions);
    const count = owner.core.getLinkUrl(
        link_id,
        if (capacity == 0) &.{} else bytes.?[0..capacity],
    ) catch |err| return sessionError(owner, err);
    out.?.* = count;
    return c.OT_OK;
}

comptime {
    std.debug.assert(highlight_layers.group_set_name_count_max == c.OT_GROUP_SET_NAME_COUNT_MAX);
    std.debug.assert(highlight_layers.group_set_name_byte_count_max == c.OT_GROUP_SET_NAME_BYTE_COUNT_MAX);
}

pub fn ot_context_group_set(
    context: ?*ContextHandle,
    names: ?[*]const u8,
    name_byte_count: u32,
    name_end_bytes: ?[*]const u32,
    name_count: u32,
    out: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    if (out == null or names == null or name_end_bytes == null) return sessionError(owner, error.InvalidOptions);
    if (name_count > highlight_layers.group_set_name_count_max) return sessionError(owner, error.GroupSetLimit);
    var slices: [highlight_layers.group_set_name_count_max][]const u8 = undefined;
    var start: u32 = 0;
    for (name_end_bytes.?[0..name_count], slices[0..name_count]) |end, *slice| {
        if (end < start or end > name_byte_count) return sessionError(owner, error.InvalidOptions);
        slice.* = names.?[start..end];
        start = end;
    }
    if (start != name_byte_count) return sessionError(owner, error.InvalidOptions);
    out.?.* = owner.core.groupSet(slices[0..name_count]) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_edit_buffer_create(context: ?*ContextHandle, options_ptr: ?*const c.ot_edit_buffer_options, out_ptr: ?*c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_edit_buffer_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const width_method = widthMethodFromC(options.width_method) catch |err| return sessionError(owner, err);
    const follow = followSessionWidth(options.*) catch |err| return sessionError(owner, err);
    const handle = owner.core.createEditBuffer(width_method) catch |err| return sessionError(owner, err);
    (owner.core.raw().getEditBuffer(handle) catch unreachable).follow_width = follow;
    out.* = handleToC(handle);
    return c.OT_OK;
}

/// Whether creation options ask a buffer to follow its session's width method.
pub fn followSessionWidth(options: c.ot_edit_buffer_options) error{InvalidOptions}!bool {
    if (options.flags & ~c.OT_EDIT_BUFFER_FOLLOW_SESSION_WIDTH != 0) return error.InvalidOptions;
    const follow = options.flags != 0;
    if (follow and options.width_method == c.OT_WIDTH_METHOD_NO_ZWJ) return error.InvalidOptions;
    return follow;
}

pub fn ot_edit_buffer_destroy(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    return destroyKind(context, edit_ptr, .edit_buffer);
}

pub fn ot_editor_view_create(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, width: u32, height: u32, out_ptr: ?*c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (width > std.math.maxInt(i32) or height > std.math.maxInt(i32)) return sessionError(owner, error.InvalidDimensions);
    out.* = handleToC(owner.core.createEditorView(handleFromC(id.*), width, height) catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_editor_view_destroy(context: ?*ContextHandle, view_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    return destroyKind(context, view_ptr, .editor_view);
}

pub fn ot_syntax_style_create(context: ?*ContextHandle, out_ptr: ?*c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = handleToC(owner.core.createSyntaxStyle() catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_syntax_style_destroy(context: ?*ContextHandle, style_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    return destroyKind(context, style_ptr, .syntax_style);
}

pub fn ot_edit_buffer_set_syntax_style(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, style_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.editSetSyntaxStyle(handleFromC(id.*), if (style_ptr) |ptr| handleFromC(ptr.*) else null) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_edit_buffer_set_text(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, bytes_ptr: ?[*]const u8, byte_count: u32, preserve_history: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (preserve_history > 1 or (byte_count != 0 and bytes_ptr == null)) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    owner.core.editSetText(handleFromC(id.*), bytes, preserve_history == 1) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_edit_buffer_insert_text(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, bytes_ptr: ?[*]const u8, byte_count: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (byte_count != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    owner.core.editInsertText(handleFromC(id.*), bytes) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_edit_buffer_delete_range(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, start_row: u32, start_col: u32, end_row: u32, end_col: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.editDeleteRange(handleFromC(id.*), .{ .row = start_row, .col = start_col }, .{ .row = end_row, .col = end_col }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_edit_buffer_set_cursor(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, row: u32, col: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.editSetCursor(handleFromC(id.*), row, col) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_edit_buffer_get_text(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, bytes_ptr: ?[*]u8, capacity: u32, out_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (capacity != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const edit = owner.core.raw().getEditBuffer(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    const byte_count = edit.buffer.tb.getByteSize();
    if (capacity != 0 and capacity < byte_count) return sessionError(owner, error.BufferTooSmall);
    out.* = if (capacity == 0) byte_count else @intCast(edit.buffer.getText(bytes_ptr.?[0..capacity]));
    return c.OT_OK;
}

pub fn ot_edit_buffer_get_info(context: ?*ContextHandle, edit_ptr: ?*const c.ot_handle, out_ptr: ?*c.ot_edit_buffer_info) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = edit_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_edit_buffer_info)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const edit = owner.core.raw().getEditBuffer(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    const cursor = edit.buffer.getPrimaryCursor();
    out.* = .{
        .struct_size = @sizeOf(c.ot_edit_buffer_info),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .content_epoch = edit.buffer.tb.getContentEpoch(),
        .byte_count = edit.buffer.tb.getByteSize(),
        .line_count = edit.buffer.tb.lineCount(),
        .cursor_row = cursor.row,
        .cursor_col = cursor.col,
        .cursor_offset = cursor.offset,
        .can_undo = @intFromBool(edit.buffer.canUndo()),
        .can_redo = @intFromBool(edit.buffer.canRedo()),
        .tab_width = edit.buffer.tb.getTabWidth(),
    };
    return c.OT_OK;
}

fn editEventCallback(userdata: ?*anyopaque, handle: ObjectHandle, event: @import("context.zig").EditEvent) void {
    const owner: *ContextHandle = @ptrCast(@alignCast(userdata.?));
    if (owner.edit_event_callback) |callback| callback(handle.context_id, handle.slot, handle.generation, @backingInt(event));
}

pub fn ot_context_set_edit_event_callback(context: ?*ContextHandle, callback: c.ot_edit_event_callback) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    owner.core.setEditEventCallback(if (callback != null) editEventCallback else null, if (callback != null) owner else null) catch |err| return sessionError(owner, err);
    owner.edit_event_callback = callback;
    return c.OT_OK;
}

pub fn ot_context_set_selection_colors(context: ?*ContextHandle, background: ?*const [4]u16, foreground: ?*const [4]u16) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    owner.core.setSelectionColors(if (background) |bg| bg.* else null, if (foreground) |fg| fg.* else null) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_editor_view(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, view_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetEditorView(handleFromC(id.*), if (view_ptr) |ptr| handleFromC(ptr.*) else null) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_editor_options(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_editor_options) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_editor_options) or options.reserved != 0 or options.reserved2 != 0 or options.show_cursor > 1 or options.blinking > 1) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    owner.core.sceneSetEditorOptions(handleFromC(id.*), .{
        .show_cursor = options.show_cursor == 1,
        .style = options.style,
        .blinking = options.blinking == 1,
        .color = options.color,
        .mouse_pointer = options.mouse_pointer,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_image_destroy(context: ?*ContextHandle, image_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    return destroyKind(context, image_ptr, .image);
}

pub fn ot_scene_set_image(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, image_ptr: ?*const c.ot_handle, fit: u32, protocol: u32, buffer_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (fit > c.OT_IMAGE_FILL or protocol > c.OT_IMAGE_PROTOCOL_BLOCKS) return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetImage(
        handleFromC(node.*),
        if (image_ptr) |id| handleFromC(id.*) else null,
        @fromBackingInt(@intCast(fit)),
        @fromBackingInt(@intCast(protocol)),
        if (buffer_ptr) |id| handleFromC(id.*) else null,
    ) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_crop(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, left: u32, top: u32, width: u32, height: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const whole = left == 0 and top == 0 and width == 0 and height == 0;
    if (!whole and (width == 0 or height == 0)) return sessionError(owner, error.InvalidOptions);
    const crop: ?@import("image.zig").Region = if (whole) null else .{ .left = left, .top = top, .width = width, .height = height };
    owner.core.sceneSetCrop(handleFromC(node.*), crop) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_draw_image(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, image_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_image_draw_options, out_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    const source = image_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    const draw = scene_record.imageDrawFromC(options) catch |err| return sessionError(owner, err);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    out.* = @intFromBool(owner.core.drawBufferImage(handleFromC(target.*), frame, handleFromC(source.*), draw) catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_session_set_image_resolution(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, terminal_width: u32, terminal_height: u32, pixel_width: u32, pixel_height: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sessionSetImageResolution(handleFromC(id.*), terminal_width, terminal_height, pixel_width, pixel_height) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_set_kitty_image_transport(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    mode: u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sessionSetKittyImageTransport(handleFromC(id.*), mode) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_get_kitty_image_transport(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    out_status_ptr: ?*c.ot_session_kitty_image_transport,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_status_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_session_kitty_image_transport)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const values = owner.core.sessionKittyImageTransportStatus(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = .{
        .struct_size = @sizeOf(c.ot_session_kitty_image_transport),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .requested = values[0],
        .effective = values[1],
        .file_state = values[2],
        .fallback = values[3],
        .pending_files = values[4],
        .pending_bytes = values[5],
    };
    return c.OT_OK;
}

pub fn ot_session_poll_kitty_image_transport(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    now_ns: u64,
    out_retry_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_retry_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = 0;
    const retry = owner.core.sessionPollKittyImageTransport(handleFromC(id.*), now_ns) catch |err| return sessionError(owner, err);
    out.* = @intFromBool(retry);
    return c.OT_OK;
}

pub fn ot_session_cancel_kitty_image_transport(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    failed: u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (failed > 1) return sessionError(owner, error.InvalidOptions);
    owner.core.sessionCancelKittyImageTransport(handleFromC(id.*), failed != 0) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_process_kitty_image_reply(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    bytes_ptr: ?[*]const u8,
    byte_count: u32,
    out_result_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_result_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = 0;
    if (byte_count != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    const result = owner.core.sessionProcessKittyImageReply(handleFromC(id.*), bytes) catch |err| return sessionError(owner, err);
    out.* = result;
    return c.OT_OK;
}

pub fn ot_session_start_kitty_file_probe(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sessionStartKittyFileProbe(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

const WidthMethod = @import("utf8.zig").WidthMethod;

/// Decodes an OT_WIDTH_METHOD_* value for every C entry point that takes one.
pub fn widthMethodFromC(value: u32) error{InvalidOptions}!WidthMethod {
    return std.enums.fromInt(WidthMethod, value) orelse error.InvalidOptions;
}

comptime {
    std.debug.assert(@backingInt(WidthMethod.wcwidth) == c.OT_WIDTH_METHOD_WCWIDTH);
    std.debug.assert(@backingInt(WidthMethod.unicode) == c.OT_WIDTH_METHOD_UNICODE);
    std.debug.assert(@backingInt(WidthMethod.no_zwj) == c.OT_WIDTH_METHOD_NO_ZWJ);
    std.debug.assert(@backingInt(WidthMethod.unicode_wide) == c.OT_WIDTH_METHOD_UNICODE_WIDE);
    std.debug.assert(std.enums.values(WidthMethod).len == 4);
}

pub fn ot_buffer_create(
    context: ?*ContextHandle,
    options_ptr: ?*const c.ot_buffer_options,
    out_buffer_ptr: ?*c.ot_handle,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_buffer_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_buffer_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (options.flags & ~@as(u32, c.OT_BUFFER_RESPECT_ALPHA) != 0) return sessionError(owner, error.InvalidOptions);
    const width_method = widthMethodFromC(options.width_method) catch |err| return sessionError(owner, err);
    const buffer = owner.core.createBuffer(options.width, options.height, .{
        .width_method = width_method,
        .respect_alpha = options.flags & c.OT_BUFFER_RESPECT_ALPHA != 0,
    }) catch |err| return sessionError(owner, err);
    out.* = handleToC(buffer);
    return c.OT_OK;
}

pub fn ot_buffer_destroy(context: ?*ContextHandle, buffer_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    return destroyKind(context, buffer_ptr, .buffer);
}

pub fn ot_buffer_resize(
    context: ?*ContextHandle,
    buffer_ptr: ?*const c.ot_handle,
    width: u32,
    height: u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = buffer_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.resizeBuffer(handleFromC(id.*), width, height) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

const bufferDrawFromC = scene_record.bufferDrawFromC;

pub fn ot_buffer_draw(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, options_ptr: ?*const c.ot_buffer_draw_header, source_ptr: ?*const c.ot_handle, text_ptr: ?[*]const u8, text_len: u32, bottom_ptr: ?[*]const u8, bottom_len: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    var draw: BufferDraw = undefined;
    bufferDrawFromC(options, &draw) catch |err| return sessionError(owner, err);
    if (text_len > c.OT_BUFFER_TEXT_BYTES_MAX or bottom_len > c.OT_BUFFER_TEXT_BYTES_MAX or
        (text_len != 0 and text_ptr == null) or (bottom_len != 0 and bottom_ptr == null) or
        (draw.operation == .compose) != (source_ptr != null) or
        (text_len != 0 and draw.operation != .text and draw.operation != .box) or
        (bottom_len != 0 and draw.operation != .box)) return sessionError(owner, error.InvalidOptions);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    draw.source = if (source_ptr) |source| handleFromC(source.*) else null;
    owner.core.drawBuffer(handleFromC(target.*), frame, &draw, if (text_ptr) |bytes| bytes[0..text_len] else &.{}, if (bottom_ptr) |bytes| bytes[0..bottom_len] else &.{}) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_stack(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, operation: u32, x: i32, y: i32, width: u32, height: u32, opacity_ptr: ?*const f32, out_ptr: ?*f32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    const opacity = opacity_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (operation > c.OT_BUFFER_STACK_CLEAR_OPACITY) return sessionError(owner, error.InvalidOptions);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    out.* = owner.core.bufferStack(handleFromC(target.*), frame, .{
        .operation = @fromBackingInt(@intCast(operation)),
        .x = x,
        .y = y,
        .width = width,
        .height = height,
        .opacity = opacity.*,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_draw_grid(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, options_ptr: ?*const c.ot_buffer_grid_options, columns_ptr: ?[*]const i32, column_count: u32, rows_ptr: ?[*]const i32, row_count: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if ((column_count != 0 and columns_ptr == null) or (row_count != 0 and rows_ptr == null)) return sessionError(owner, error.InvalidOptions);
    const grid = scene_record.gridFromC(options) catch |err| return sessionError(owner, err);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    owner.core.drawGrid(handleFromC(target.*), frame, grid, if (columns_ptr) |ptr| ptr[0..column_count] else &.{}, if (rows_ptr) |ptr| ptr[0..row_count] else &.{}) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_draw_packed(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, data_ptr: ?[*]const u8, byte_count: u32, x: i32, y: i32, width: u32, height: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (byte_count != 0 and data_ptr == null) return sessionError(owner, error.InvalidOptions);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    owner.core.drawPackedBuffer(handleFromC(target.*), frame, if (data_ptr) |ptr| ptr[0..byte_count] else &.{}, x, y, width, height) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_draw_supersample(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, data_ptr: ?[*]const u8, byte_count: u32, x: i32, y: i32, format: u32, stride: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (byte_count != 0 and data_ptr == null) return sessionError(owner, error.InvalidOptions);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    owner.core.drawSuperSampleBuffer(handleFromC(target.*), frame, if (data_ptr) |ptr| ptr[0..byte_count] else &.{}, x, y, format, stride) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_draw_grayscale(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, data_ptr: ?[*]align(1) const f32, sample_count: u32, x: i32, y: i32, width: u32, height: u32, foreground: ?*const [4]u16, background: ?*const [4]u16, supersampled: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    if ((sample_count != 0 and data_ptr == null) or supersampled > 1) return sessionError(owner, error.InvalidOptions);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    owner.core.drawGrayscaleBuffer(handleFromC(target.*), frame, if (data_ptr) |ptr| ptr[0..sample_count] else &.{}, x, y, width, height, if (foreground) |fg| fg.* else null, if (background) |bg| bg.* else null, supersampled == 1) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_color_matrix(context: ?*ContextHandle, target_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, matrix_ptr: ?[*]align(1) const f32, matrix_count: u32, mask_ptr: ?[*]align(1) const f32, mask_count: u32, strength_ptr: ?*const f32, channel: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const target = target_ptr orelse return sessionError(owner, error.InvalidOptions);
    const strength = strength_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (matrix_count != 16 or matrix_ptr == null or (mask_count != 0 and mask_ptr == null)) return sessionError(owner, error.InvalidOptions);
    const frame = if (frame_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    owner.core.colorMatrixBuffer(handleFromC(target.*), frame, matrix_ptr.?[0..matrix_count], if (mask_ptr) |ptr| ptr[0..mask_count] else null, strength.*, channel) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_draw_editor_view(context: ?*ContextHandle, target: ?*const c.ot_handle, frame: ?*const c.ot_scene_frame_request, source: ?*const c.ot_handle, x: i32, y: i32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    if (target == null or source == null) return sessionError(owner, error.InvalidOptions);
    const request = if (frame) |p| frameRequestFromC(p.*) catch |err| return sessionError(owner, err) else null;
    owner.core.drawEditorView(handleFromC(target.?.*), request, handleFromC(source.?.*), x, y) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_draw_scene_body(context: ?*ContextHandle, target: ?*const c.ot_handle, frame: ?*const c.ot_scene_frame_request, source: ?*const c.ot_handle, x: i32, y: i32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    if (target == null or source == null) return sessionError(owner, error.InvalidOptions);
    const request = if (frame) |p| frameRequestFromC(p.*) catch |err| return sessionError(owner, err) else null;
    owner.core.drawSceneBody(handleFromC(target.?.*), request, handleFromC(source.?.*), x, y) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_acquire_lease(
    context: ?*ContextHandle,
    buffer_ptr: ?*const c.ot_handle,
    out_snapshot_ptr: ?*c.ot_buffer_lease_snapshot,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = buffer_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_snapshot_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_buffer_lease_snapshot)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (out.reserved != 0) return sessionError(owner, error.InvalidOptions);
    const lease = owner.core.acquireOwnedBufferLease(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return writeBufferLeaseSnapshot(owner, lease, out);
}

pub fn ot_session_create(
    context: ?*ContextHandle,
    options_ptr: ?*const c.ot_session_options,
    out_session_ptr: ?*c.ot_handle,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_session_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_session_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (options.reserved != 0) return sessionError(owner, error.InvalidOptions);
    if (options.chunk_size == 0 or options.max_bytes == 0 or
        options.max_bytes % options.chunk_size != 0 or
        options.max_bytes / options.chunk_size > std.math.maxInt(u32))
    {
        return sessionError(owner, error.InvalidOptions);
    }
    const session = owner.core.createSession(.{
        .chunk_size = options.chunk_size,
        .chunk_count = @intCast(options.max_bytes / options.chunk_size),
        .span_capacity = options.span_capacity,
        .control_capacity = options.control_capacity,
    }) catch |err| return sessionError(owner, err);
    out.* = handleToC(session);
    return c.OT_OK;
}

pub fn ot_session_get_write_limit(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    out_bytes_ptr: ?*u64,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_bytes_ptr orelse return sessionError(owner, error.InvalidOptions);
    const value = owner.core.raw().getSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = @min(value.output.atomicByteLimit(), std.math.maxInt(u32));
    return c.OT_OK;
}

pub fn ot_session_write(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    bytes_ptr: ?[*]const u8,
    byte_count: u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (byte_count != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    owner.core.writeSession(handleFromC(id.*), bytes) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_attach_renderer(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    options_ptr: ?*const c.ot_session_renderer_options,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_session_renderer_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (options.remote > 1 or options.reserved != 0) return sessionError(owner, error.InvalidOptions);
    owner.core.attachSessionRenderer(handleFromC(id.*), options.width, options.height, .{
        .remote_mode = if (options.remote == 1) .remote else .local,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_attach_renderer_with_env(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    options_ptr: ?*const c.ot_session_renderer_env_options,
    environment_ptr: ?[*]const u8,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_session_renderer_env_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const session = @import("session.zig");
    if (options.reserved != 0 or options.remote_mode > c.OT_SESSION_REMOTE_REMOTE or
        options.entry_count > session.environment_entries_max or options.byte_count > session.environment_bytes_max or
        (options.byte_count != 0 and environment_ptr == null)) return sessionError(owner, error.InvalidOptions);
    const bytes = if (environment_ptr) |ptr| ptr[0..options.byte_count] else &.{};
    var entries: [session.environment_entries_max]session.EnvironmentEntry = undefined;
    var offset: usize = 0;
    for (entries[0..options.entry_count]) |*entry| {
        if (bytes.len - offset < 8) return sessionError(owner, error.InvalidOptions);
        const key_len = std.mem.readInt(u32, bytes[offset..][0..4], .little);
        const value_len = std.mem.readInt(u32, bytes[offset + 4 ..][0..4], .little);
        offset += 8;
        if (key_len > bytes.len - offset) return sessionError(owner, error.InvalidOptions);
        entry.key = bytes[offset..][0..key_len];
        offset += key_len;
        if (value_len > bytes.len - offset) return sessionError(owner, error.InvalidOptions);
        entry.value = bytes[offset..][0..value_len];
        offset += value_len;
    }
    if (offset != bytes.len) return sessionError(owner, error.InvalidOptions);
    owner.core.attachSessionRenderer(handleFromC(id.*), options.width, options.height, .{
        .remote_mode = switch (options.remote_mode) {
            c.OT_SESSION_REMOTE_AUTO => .auto,
            c.OT_SESSION_REMOTE_LOCAL => .local,
            c.OT_SESSION_REMOTE_REMOTE => .remote,
            else => unreachable,
        },
        .forwarded_env = entries[0..options.entry_count],
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_render(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    force: u32,
    out_result_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_result_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (force > 1) return sessionError(owner, error.InvalidOptions);
    const result = owner.core.renderSession(handleFromC(id.*), force == 1) catch |err| return sessionError(owner, err);
    out.* = renderStatusToC(result);
    return c.OT_OK;
}

pub fn renderStatusToC(result: @import("session.zig").RenderStatus) u32 {
    return switch (result) {
        .presented => c.OT_RENDER_PRESENTED,
        .pending => c.OT_RENDER_PENDING,
        .skipped => c.OT_RENDER_SKIPPED,
        .failed => c.OT_RENDER_FAILED,
    };
}

pub fn ot_session_resize_renderer(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    width: u32,
    height: u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.resizeSessionRenderer(handleFromC(id.*), width, height) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_draw_buffer(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    source_ptr: ?*const c.ot_handle,
    x: i32,
    y: i32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const session = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const source = source_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.drawSessionBuffer(handleFromC(session.*), handleFromC(source.*), x, y) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_set_debug_overlay(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, enabled: u32, corner: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (enabled > 1) return sessionError(owner, error.InvalidOptions);
    owner.core.sessionSetDebugOverlay(handleFromC(id.*), enabled == 1, corner) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_update_stats(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, overall_ms: f64, fps: u32, callback_ms: f64) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sessionUpdateStats(handleFromC(id.*), overall_ms, fps, callback_ms) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_update_memory_stats(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, heap_used: u32, heap_total: u32, array_buffers: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sessionUpdateMemoryStats(handleFromC(id.*), heap_used, heap_total, array_buffers) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_dump_hit_grid(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sessionDumpHitGrid(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_get_renderer_state(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    out_state_ptr: ?*c.ot_session_renderer_state,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_state_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_session_renderer_state)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const value = owner.core.raw().getSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    const attached = value.renderer orelse return sessionError(owner, error.RendererNotAttached);
    out.* = .{
        .struct_size = @sizeOf(c.ot_session_renderer_state),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .width = attached.width,
        .height = attached.height,
        .frame_count = attached.getRenderStats().frameCount,
        .frame_pending = @intFromBool(value.frame_end_offset != null),
        .image_uploads_pending = attached.imageUploadsPending(),
        .dropped_frames = attached.dropped_frames,
        .dropped_frame_bytes = attached.dropped_frame_bytes,
    };
    return c.OT_OK;
}

pub fn ot_session_acquire_buffer_lease(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    which: u32,
    out_snapshot_ptr: ?*c.ot_buffer_lease_snapshot,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_snapshot_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_buffer_lease_snapshot)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (out.reserved != 0) return sessionError(owner, error.InvalidOptions);
    const target: @import("context.zig").RendererBuffer = switch (which) {
        c.OT_SESSION_BUFFER_CURRENT => .current,
        c.OT_SESSION_BUFFER_NEXT => .next,
        else => return sessionError(owner, error.InvalidOptions),
    };
    const lease = owner.core.acquireSessionBufferLease(handleFromC(id.*), target) catch |err| return sessionError(owner, err);
    return writeBufferLeaseSnapshot(owner, lease, out);
}

pub fn ot_session_get_link_id(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    x: i32,
    y: i32,
    out_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    const link_id = owner.core.sessionGetLinkId(handleFromC(id.*), x, y) catch |err| return sessionError(owner, err);
    out.* = link_id;
    return c.OT_OK;
}

fn writeBufferLeaseSnapshot(owner: *ContextHandle, lease: ObjectHandle, out: *c.ot_buffer_lease_snapshot) c.ot_status {
    const snapshot = owner.core.bufferLeaseSnapshot(lease) catch |err| {
        owner.core.releaseBufferLease(lease) catch unreachable;
        return sessionError(owner, err);
    };
    out.* = .{
        .struct_size = @sizeOf(c.ot_buffer_lease_snapshot),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .lease = handleToC(lease),
        .width = snapshot.width,
        .height = snapshot.height,
        .generation = snapshot.generation,
        .char_ptr = @intFromPtr(snapshot.buffer.char.ptr),
        .fg_ptr = @intFromPtr(snapshot.buffer.fg.ptr),
        .bg_ptr = @intFromPtr(snapshot.buffer.bg.ptr),
        .attributes_ptr = @intFromPtr(snapshot.buffer.attributes.ptr),
        .reserved = 0,
    };
    return c.OT_OK;
}

pub fn ot_buffer_lease_validate(context: ?*ContextHandle, lease_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = lease_ptr orelse return sessionError(owner, error.InvalidOptions);
    _ = owner.core.bufferLeaseSnapshot(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_lease_release(context: ?*ContextHandle, lease_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = lease_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.releaseBufferLease(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_lease_get_real_char_size(context: ?*ContextHandle, lease_ptr: ?*const c.ot_handle, add_line_breaks: u32, out_size_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = lease_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_size_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (add_line_breaks > 1) return sessionError(owner, error.InvalidOptions);
    const snapshot = owner.core.bufferLeaseSnapshot(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = snapshot.getRealCharSize(add_line_breaks == 1) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_buffer_lease_write_resolved_chars(context: ?*ContextHandle, lease_ptr: ?*const c.ot_handle, bytes_ptr: ?[*]u8, capacity: u32, add_line_breaks: u32, cell_lengths_ptr: ?[*]u8, cell_capacity: u32, out_written_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = lease_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_written_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (add_line_breaks > 1 or (capacity != 0 and bytes_ptr == null)) return sessionError(owner, error.InvalidOptions);
    if (cell_capacity != 0 and cell_lengths_ptr == null) return sessionError(owner, error.InvalidOptions);
    const snapshot = owner.core.bufferLeaseSnapshot(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    const bytes: []u8 = if (bytes_ptr) |ptr| ptr[0..capacity] else &.{};
    out.* = if (cell_lengths_ptr) |lengths|
        snapshot.writeResolvedCells(bytes, add_line_breaks == 1, lengths[0..cell_capacity]) catch |err| return sessionError(owner, err)
    else
        snapshot.writeResolvedChars(bytes, add_line_breaks == 1) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_read_output(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    bytes_ptr: ?[*]u8,
    capacity: u32,
    out_ticket_ptr: ?*c.ot_output_ticket,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ticket_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (capacity != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const bytes: []u8 = if (bytes_ptr) |ptr| ptr[0..capacity] else &.{};
    const ticket = owner.core.readOutput(handleFromC(id.*), bytes) catch |err| return sessionError(owner, err);
    out.* = if (ticket) |value| .{
        .session = handleToC(value.session),
        .request_id = value.request_id,
        .byte_count = value.len,
        .reserved = 0,
    } else std.mem.zeroes(c.ot_output_ticket);
    return c.OT_OK;
}

const OutputWriter = struct {
    user_data: ?*anyopaque,
    callback: *const fn (?*anyopaque, [*]const u8, u32) callconv(.c) i64,

    pub fn write(self: OutputWriter, bytes: []const u8) error{WriteFailed}!usize {
        const count = self.callback(self.user_data, bytes.ptr, @intCast(bytes.len));
        if (count < 0 or count > bytes.len) return error.WriteFailed;
        return @intCast(count);
    }
};

pub fn ot_session_drain_output(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    max_bytes: u32,
    out_written_ptr: ?*u32,
    user_data: ?*anyopaque,
    writer: c.ot_output_write_callback,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_written_ptr orelse return sessionError(owner, error.InvalidOptions);
    const callback = writer orelse return sessionError(owner, error.InvalidOptions);
    out.* = owner.core.drainOutput(handleFromC(id.*), OutputWriter{
        .user_data = user_data,
        .callback = callback,
    }, max_bytes) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_drain_stdout(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    max_bytes: u32,
    out_written_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_written_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = owner.core.drainStdout(handleFromC(id.*), max_bytes) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_post_stdout(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    max_bytes: u32,
    wait: u32,
    out_state_ptr: ?*u32,
    out_written_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out_state = out_state_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out_written = out_written_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (wait > 1) return sessionError(owner, error.InvalidOptions);
    const result = owner.core.postStdout(handleFromC(id.*), max_bytes, wait == 1) catch |err| return sessionError(owner, err);
    out_state.* = if (result.in_flight) c.OT_STDOUT_IN_FLIGHT else c.OT_STDOUT_IDLE;
    out_written.* = result.written;
    return c.OT_OK;
}

pub fn ot_session_setup_terminal(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    options_ptr: ?*const c.ot_session_terminal_options,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_session_terminal_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const sync_flags: u32 = c.OT_TERMINAL_SYNC_ALWAYS | c.OT_TERMINAL_SYNC_NEVER;
    const known_flags: u32 = c.OT_TERMINAL_ALTERNATE_SCREEN | c.OT_TERMINAL_MOUSE |
        c.OT_TERMINAL_MOUSE_MOVEMENT | c.OT_TERMINAL_CLEAR_ON_CLOSE | c.OT_TERMINAL_REPLY_SENTINEL | sync_flags |
        c.OT_TERMINAL_HOST_MULTIPLEXER;
    if (options.flags & ~known_flags != 0 or options.kitty_keyboard_flags & ~@as(u32, c.OT_KITTY_KEYBOARD_ALL) != 0) {
        return sessionError(owner, error.InvalidOptions);
    }
    owner.core.setupSessionTerminal(handleFromC(id.*), .{
        .use_alternate_screen = options.flags & c.OT_TERMINAL_ALTERNATE_SCREEN != 0,
        .mouse = options.flags & c.OT_TERMINAL_MOUSE != 0,
        .mouse_movement = options.flags & c.OT_TERMINAL_MOUSE_MOVEMENT != 0,
        .clear_on_close = options.flags & c.OT_TERMINAL_CLEAR_ON_CLOSE != 0,
        .reply_sentinel = options.flags & c.OT_TERMINAL_REPLY_SENTINEL != 0,
        .host_multiplexer = options.flags & c.OT_TERMINAL_HOST_MULTIPLEXER != 0,
        .synchronized_output = switch (options.flags & sync_flags) {
            0 => .auto,
            c.OT_TERMINAL_SYNC_ALWAYS => .always,
            c.OT_TERMINAL_SYNC_NEVER => .never,
            else => return sessionError(owner, error.InvalidOptions),
        },
        .kitty_keyboard_flags = @intCast(options.kitty_keyboard_flags),
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_suspend(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.suspendSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_resume(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.resumeSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_get_terminal_state(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    out_phase_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_phase_ptr orelse return sessionError(owner, error.InvalidOptions);
    const state = owner.core.getSessionTerminalState(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = switch (state.phase) {
        .uninitialized => c.OT_TERMINAL_UNINITIALIZED,
        .setting_up => c.OT_TERMINAL_SETTING_UP,
        .active => c.OT_TERMINAL_ACTIVE,
        .suspending => c.OT_TERMINAL_SUSPENDING,
        .suspended => c.OT_TERMINAL_SUSPENDED,
        .resuming => c.OT_TERMINAL_RESUMING,
        .closing => c.OT_TERMINAL_CLOSING,
        .restored => c.OT_TERMINAL_RESTORED,
        .failed => c.OT_TERMINAL_FAILED,
        .cancelled => c.OT_TERMINAL_CANCELLED,
    };
    return c.OT_OK;
}

pub fn ot_session_pump(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    now_ns: u64,
    work_budget: u32,
    out_result_ptr: ?*c.ot_session_pump_result,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_result_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_session_pump_result)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const result = owner.core.pumpSession(handleFromC(id.*), now_ns, work_budget) catch |err| return sessionError(owner, err);
    out.* = .{
        .struct_size = @sizeOf(c.ot_session_pump_result),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .status = switch (result.status) {
            .idle => c.OT_PUMP_IDLE,
            .again => c.OT_PUMP_AGAIN,
            .output_pending => c.OT_PUMP_OUTPUT_PENDING,
            .wait_until => c.OT_PUMP_WAIT_UNTIL,
            .closed => c.OT_PUMP_CLOSED,
        },
        .reserved = 0,
        .deadline_ns = result.deadline_ns orelse 0,
    };
    return c.OT_OK;
}

pub fn ot_session_pump_exit(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    out_status_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_status_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.beginMutation() catch |err| return sessionError(owner, err);
    defer owner.core.mutating = false;
    const session = owner.core.raw().getSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    const result = session.pumpExit() catch |err| return sessionError(owner, err);
    out.* = switch (result) {
        .again => c.OT_PUMP_AGAIN,
        .output_pending => c.OT_PUMP_OUTPUT_PENDING,
        .closed => c.OT_PUMP_CLOSED,
        .idle, .wait_until => unreachable,
    };
    return c.OT_OK;
}

pub fn ot_session_control(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    options_ptr: ?*const c.ot_session_control_options,
    bytes_ptr: ?[*]const u8,
    byte_count: u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_session_control_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (options.reserved != 0 or (byte_count != 0 and bytes_ptr == null)) return sessionError(owner, error.InvalidOptions);
    const payload = options.kind == c.OT_CONTROL_CAPABILITY_RESPONSE or options.kind == c.OT_CONTROL_TITLE or options.kind == c.OT_CONTROL_CURSOR or options.kind == c.OT_CONTROL_PALETTE_QUERY or
        options.kind == c.OT_CONTROL_PROGRAM_STATUS or options.kind == c.OT_CONTROL_PROGRAM_RESUME;
    const argument_max: u32 = switch (options.kind) {
        c.OT_CONTROL_MOUSE => @backingInt(@import("session.zig").MouseMode.motion),
        c.OT_CONTROL_KITTY_KEYBOARD_FLAGS => c.OT_KITTY_KEYBOARD_ALL,
        c.OT_CONTROL_QUERY_PIXEL_RESOLUTION, c.OT_CONTROL_QUERY_THEME_COLORS, c.OT_CONTROL_PALETTE_QUERY => 1,
        else => 0,
    };
    if ((!payload and byte_count != 0) or options.argument > argument_max) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    const argv_max = @import("session.zig").program_resume_argv_max;
    var argv: [argv_max][]const u8 = undefined;
    const command: @import("session.zig").Control = switch (options.kind) {
        c.OT_CONTROL_CAPABILITY_RESPONSE => .{ .capability_response = bytes },
        c.OT_CONTROL_TITLE => .{ .title = bytes },
        c.OT_CONTROL_MOUSE => .{ .mouse = @fromBackingInt(@intCast(options.argument)) },
        c.OT_CONTROL_KITTY_KEYBOARD_FLAGS => .{ .kitty_keyboard_flags = @intCast(options.argument) },
        c.OT_CONTROL_RESTORE_MODES => .restore_modes,
        c.OT_CONTROL_QUERY_PIXEL_RESOLUTION => .{ .query_pixel_resolution = options.argument != 0 },
        c.OT_CONTROL_QUERY_THEME_COLORS => .{ .query_theme_colors = options.argument != 0 },
        c.OT_CONTROL_RESET_BACKGROUND => .reset_background,
        c.OT_CONTROL_END_REPLY_SENTINEL => .end_reply_sentinel,
        c.OT_CONTROL_PALETTE_QUERY => .{ .palette_query = .{ .bytes = bytes, .sentinel = options.argument != 0 } },
        c.OT_CONTROL_CURSOR => blk: {
            if (bytes.len != @sizeOf(c.ot_session_cursor_update)) return sessionError(owner, error.InvalidOptions);
            var update: c.ot_session_cursor_update = undefined;
            @memcpy(std.mem.asBytes(&update), bytes);
            if (update.fields & ~@as(u32, c.OT_CURSOR_POSITION | c.OT_CURSOR_STYLE | c.OT_CURSOR_BLINKING | c.OT_CURSOR_COLOR | c.OT_CURSOR_MOUSE_POINTER) != 0 or update.visible > 1 or update.style > c.OT_CURSOR_STYLE_DEFAULT or
                update.blinking > 1 or update.mouse_pointer > c.OT_MOUSE_POINTER_MAX) return sessionError(owner, error.InvalidOptions);
            if (update.fields & c.OT_CURSOR_POSITION == 0 and (update.x != 0 or update.y != 0 or update.visible != 0)) {
                return sessionError(owner, error.InvalidOptions);
            }
            if ((update.fields & c.OT_CURSOR_STYLE == 0 and update.style != 0) or
                (update.fields & c.OT_CURSOR_BLINKING == 0 and update.blinking != 0) or
                (update.fields & c.OT_CURSOR_MOUSE_POINTER == 0 and update.mouse_pointer != 0)) return sessionError(owner, error.InvalidOptions);
            if (update.fields & c.OT_CURSOR_COLOR == 0) {
                for (update.color) |channel| if (channel != 0) return sessionError(owner, error.InvalidOptions);
            }
            break :blk .{ .cursor = .{
                .position = if (update.fields & c.OT_CURSOR_POSITION != 0) .{
                    .x = update.x,
                    .y = update.y,
                    .visible = update.visible != 0,
                } else null,
                .style = if (update.fields & c.OT_CURSOR_STYLE != 0) @fromBackingInt(@intCast(update.style)) else null,
                .blinking = if (update.fields & c.OT_CURSOR_BLINKING != 0) update.blinking != 0 else null,
                .color = if (update.fields & c.OT_CURSOR_COLOR != 0) update.color else null,
                .cursor = if (update.fields & c.OT_CURSOR_MOUSE_POINTER != 0) @fromBackingInt(@intCast(update.mouse_pointer)) else null,
            } };
        },
        c.OT_CONTROL_PROGRAM_STATUS => blk: {
            const header_len = @sizeOf(c.ot_session_program_status);
            if (bytes.len < header_len) return sessionError(owner, error.InvalidOptions);
            var report: c.ot_session_program_status = undefined;
            @memcpy(std.mem.asBytes(&report), bytes[0..header_len]);
            if (report.state < c.OT_PROGRAM_STATE_IDLE or report.state > c.OT_PROGRAM_STATE_CLEAR or report.kind > c.OT_PROGRAM_KIND_AUTH or
                report.fields & ~@as(u32, c.OT_PROGRAM_STATUS_PROGRESS) != 0 or report.progress > std.math.maxInt(u8) or
                (report.fields & c.OT_PROGRAM_STATUS_PROGRESS == 0 and report.progress != 0)) return sessionError(owner, error.InvalidOptions);
            const text = bytes[header_len..];
            const text_len = @as(u64, report.id_len) + report.app_len + report.title_len + report.message_len;
            if (text_len != text.len) return sessionError(owner, error.InvalidOptions);
            const app_start = report.id_len;
            const title_start = app_start + report.app_len;
            const message_start = title_start + report.title_len;
            break :blk .{ .program_status = .{
                .state = @fromBackingInt(@intCast(report.state)),
                .kind = if (report.kind == 0) null else @fromBackingInt(@intCast(report.kind)),
                .progress = if (report.fields & c.OT_PROGRAM_STATUS_PROGRESS != 0) @intCast(report.progress) else null,
                .id = text[0..app_start],
                .app = text[app_start..title_start],
                .title = text[title_start..message_start],
                .message = text[message_start..],
            } };
        },
        c.OT_CONTROL_PROGRAM_RESUME => blk: {
            const header_len = @sizeOf(c.ot_session_program_resume);
            if (bytes.len < header_len) return sessionError(owner, error.InvalidOptions);
            var report: c.ot_session_program_resume = undefined;
            @memcpy(std.mem.asBytes(&report), bytes[0..header_len]);
            // More elements than the protocol allows are invalid, and the copy below holds only that many.
            if (report.flags & ~@as(u32, c.OT_PROGRAM_RESUME_CLEAR) != 0 or report.reserved != 0 or
                report.argc > argv_max or bytes.len - header_len < 4 * report.argc) return sessionError(owner, error.InvalidOptions);
            const text = bytes[header_len + 4 * report.argc ..];
            var offset = @as(u64, report.token_len) + report.cwd_len;
            for (argv[0..report.argc], 0..) |*element, index| {
                const length = std.mem.readInt(u32, bytes[header_len + 4 * index ..][0..4], .little);
                if (offset + length > text.len) return sessionError(owner, error.InvalidOptions);
                element.* = text[@intCast(offset)..][0..length];
                offset += length;
            }
            if (offset != text.len) return sessionError(owner, error.InvalidOptions);
            break :blk .{ .program_resume = .{
                .token = text[0..report.token_len],
                .cwd = text[report.token_len..][0..report.cwd_len],
                .pid = report.pid,
                .time = report.time,
                .argv = argv[0..report.argc],
                .clear = report.flags & c.OT_PROGRAM_RESUME_CLEAR != 0,
            } };
        },
        else => return sessionError(owner, error.InvalidOptions),
    };
    owner.core.controlSession(handleFromC(id.*), command) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_clipboard(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    target: u32,
    bytes_ptr: ?[*]const u8,
    byte_count: u32,
    out_written_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_written_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = 0;
    if (target > 3 or (byte_count != 0 and bytes_ptr == null)) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    out.* = @intFromBool(owner.core.writeSessionClipboard(handleFromC(id.*), @fromBackingInt(@intCast(target)), bytes) catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_session_set_palette_state(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, palette_ptr: ?[*]const [4]u16, color_count: u32, foreground_ptr: ?*const [4]u16, background_ptr: ?*const [4]u16, epoch: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const foreground = foreground_ptr orelse return sessionError(owner, error.InvalidOptions);
    const background = background_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (color_count > 256 or (color_count != 0 and palette_ptr == null)) return sessionError(owner, error.InvalidOptions);
    for (foreground.*) |channel| if (channel > 255) return sessionError(owner, error.InvalidOptions);
    for (background.*) |channel| if (channel > 255) return sessionError(owner, error.InvalidOptions);
    const palette = if (palette_ptr) |ptr| ptr[0..color_count] else &.{};
    for (palette) |color| {
        for (color) |channel| if (channel > 255) return sessionError(owner, error.InvalidOptions);
    }
    owner.core.beginMutation() catch |err| return sessionError(owner, err);
    defer owner.core.mutating = false;
    const value = owner.core.raw().getSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    value.setPaletteState(palette, foreground.*, background.*, epoch) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_notification(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, message_ptr: ?[*]const u8, message_len: u32, title_ptr: ?[*]const u8, title_len: u32, out_written_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_written_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = 0;
    if ((message_len != 0 and message_ptr == null) or (title_len != 0 and title_ptr == null)) return sessionError(owner, error.InvalidOptions);
    owner.core.beginMutation() catch |err| return sessionError(owner, err);
    defer owner.core.mutating = false;
    const value = owner.core.raw().getSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = @intFromBool(value.triggerNotification(if (message_ptr) |ptr| ptr[0..message_len] else &.{}, if (title_ptr) |ptr| ptr[0..title_len] else null) catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_session_get_capabilities(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    out_capabilities_ptr: ?*c.ot_session_capabilities,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_capabilities_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_session_capabilities)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const value = owner.core.raw().getSessionRenderer(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    const term = &value.terminal;
    const caps = term.getCapabilities();
    var result = std.mem.zeroes(c.ot_session_capabilities);
    result.struct_size = @sizeOf(c.ot_session_capabilities);
    result.abi_version = c.OT_CONTEXT_ABI_VERSION;
    inline for (.{
        .{ "kitty_keyboard", c.OT_CAP_KITTY_KEYBOARD },
        .{ "kitty_graphics", c.OT_CAP_KITTY_GRAPHICS },
        .{ "rgb", c.OT_CAP_RGB },
        .{ "ansi256", c.OT_CAP_ANSI256 },
        .{ "sgr_pixels", c.OT_CAP_SGR_PIXELS },
        .{ "color_scheme_updates", c.OT_CAP_COLOR_SCHEME_UPDATES },
        .{ "explicit_width", c.OT_CAP_EXPLICIT_WIDTH },
        .{ "scaled_text", c.OT_CAP_SCALED_TEXT },
        .{ "sixel", c.OT_CAP_SIXEL },
        .{ "focus_tracking", c.OT_CAP_FOCUS_TRACKING },
        .{ "sync", c.OT_CAP_SYNC },
        .{ "bracketed_paste", c.OT_CAP_BRACKETED_PASTE },
        .{ "hyperlinks", c.OT_CAP_HYPERLINKS },
        .{ "osc52", c.OT_CAP_OSC52 },
        .{ "notifications", c.OT_CAP_NOTIFICATIONS },
        .{ "explicit_cursor_positioning", c.OT_CAP_EXPLICIT_CURSOR_POSITIONING },
        .{ "remote", c.OT_CAP_REMOTE },
        .{ "program_status", c.OT_CAP_PROGRAM_STATUS },
    }) |field| {
        if (@field(caps, field[0])) result.flags |= field[1];
    }
    result.width_method = @backingInt(caps.unicode);
    result.multiplexer = @backingInt(term.multiplexer);
    result.image_protocol = @backingInt(term.image_protocol);
    result.osc52_support = @backingInt(term.osc52_support);
    result.kitty_keyboard_flags = term.opts.kitty_keyboard_flags;
    result.term_name_len = @intCast(term.term_info.name_len);
    result.term_version_len = @intCast(term.term_info.version_len);
    result.term_from_xtversion = @intFromBool(term.term_info.from_xtversion);
    @memcpy(result.term_name[0..result.term_name_len], term.term_info.name[0..result.term_name_len]);
    @memcpy(result.term_version[0..result.term_version_len], term.term_info.version[0..result.term_version_len]);
    out.* = result;
    return c.OT_OK;
}

pub fn ot_session_complete_output(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    ticket_ptr: ?*const c.ot_output_ticket,
    success: u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const ticket = ticket_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (success > 1 or ticket.reserved != 0) return sessionError(owner, error.InvalidOptions);
    owner.core.completeOutput(handleFromC(id.*), .{
        .session = handleFromC(ticket.session),
        .request_id = ticket.request_id,
        .len = ticket.byte_count,
    }, if (success == 1) .written else .failed) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_close(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.beginSessionClose(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_drop_output(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.dropSessionOutput(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_terminal_flush_input() callconv(.c) c.ot_status {
    @import("terminal.zig").flushInput();
    return c.OT_OK;
}

test "ot_terminal_flush_input is best effort and returns OK" {
    try std.testing.expectEqual(c.OT_OK, ot_terminal_flush_input());
}

pub fn ot_session_cancel(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.cancelSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_session_get_state(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    out_state_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_state_ptr orelse return sessionError(owner, error.InvalidOptions);
    const session = owner.core.raw().getSession(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = switch (session.state) {
        .open => c.OT_SESSION_OPEN,
        .closing => c.OT_SESSION_CLOSING,
        .closed => c.OT_SESSION_CLOSED_STATE,
        .failed => c.OT_SESSION_FAILED,
        .cancelled => c.OT_SESSION_CANCELLED_STATE,
    };
    return c.OT_OK;
}

pub fn ot_session_destroy(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    return destroyKind(context, session_ptr, .session);
}

pub fn ot_scene_create_node(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, kind: u32, num: u32, out_node_ptr: ?*c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const result = owner.core.sceneCreateNode(handleFromC(id.*), kind, num) catch |err| return sessionError(owner, err);
    out.* = handleToC(result);
    return c.OT_OK;
}

pub fn ot_scene_destroy_node(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneDestroyNode(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_move_node(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, parent_ptr: ?*const c.ot_handle, index: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const parent = if (parent_ptr) |ptr| handleFromC(ptr.*) else null;
    owner.core.sceneMoveNode(handleFromC(id.*), parent, index) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_clear_children(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneClearChildren(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_measure(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, callback: c.ot_scene_measure_callback) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetMeasure(handleFromC(id.*), @ptrCast(callback)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_has_measure(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, out_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = @intFromBool(owner.core.sceneHasMeasure(handleFromC(id.*)) catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_scene_reaches_hooks(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, out_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = @intFromBool(owner.core.sceneReachesHooks(handleFromC(id.*)) catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_scene_painted(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, out_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = @intFromBool(owner.core.scenePainted(handleFromC(id.*)) catch |err| return sessionError(owner, err));
    return c.OT_OK;
}

pub fn ot_scene_mark_dirty(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneMarkDirty(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_style(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, group: u32, kind: u32, edge: u32, unit: u32, value: f32, flags: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetStyle(handleFromC(id.*), group, kind, edge, unit, value, flags) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_get_style(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, group: u32, kind: u32, edge: u32, out_ptr: ?*c.ot_scene_style_value) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_style_value)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const result = owner.core.sceneGetStyle(handleFromC(id.*), group, kind, edge) catch |err| return sessionError(owner, err);
    out.* = .{ .struct_size = @sizeOf(c.ot_scene_style_value), .abi_version = c.OT_CONTEXT_ABI_VERSION, .unit = result.unit, .value = result.value };
    return c.OT_OK;
}

pub fn ot_scene_set_paint(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_paint_options) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_paint_options) or options.reserved != 0 or options.focusable > 1) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    owner.core.sceneSetPaint(handleFromC(id.*), paintFromC(options)) catch |err| {
        return sessionError(owner, err);
    };
    return c.OT_OK;
}

/// Maps validated paint options onto the scene record. Callers check
/// size/version, reserved, and focusable first.
fn paintFromC(options: *const c.ot_scene_paint_options) scene.Paint {
    return .{
        .zIndex = options.z_index,
        .opacity = options.opacity,
        .translateX = options.translate_x,
        .translateY = options.translate_y,
        .borderSides = options.border_sides,
        .shouldFill = options.should_fill,
        .background = options.background,
        .borderColor = options.border_color,
        .borderStyle = options.border_style,
        .focusable = options.focusable == 1,
        .focusedBorderColor = options.focused_border_color,
    };
}

pub fn ot_scene_flush(
    context: ?*ContextHandle,
    updates_ptr: ?[*]const u8,
    byte_count: u32,
    out_applied_ptr: ?*u32,
) callconv(.c) c.ot_status {
    if (out_applied_ptr) |out| out.* = 0;
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const out = out_applied_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (byte_count > c.OT_SCENE_PROPERTY_BYTES_MAX) return sessionError(owner, error.ObjectLimit);
    if (byte_count != 0 and updates_ptr == null) return sessionError(owner, error.InvalidOptions);
    if (byte_count == 0) return c.OT_OK;
    // One admission covers the whole batch; the Locked setters do not call user code.
    owner.core.beginMutation() catch unreachable;
    defer owner.core.mutating = false;
    const updates = updates_ptr.?[0..byte_count];
    var offset: u32 = 0;
    while (offset < byte_count) {
        if (out.* == c.OT_SCENE_MUTATIONS_MAX) return sessionError(owner, error.ObjectLimit);
        const remaining = updates[offset..];
        if (remaining.len < @sizeOf(c.ot_scene_property_update)) return sessionError(owner, error.InvalidOptions);
        const header = readProperty(c.ot_scene_property_update, remaining);
        const size = propertySize(header.fields) catch |err| return sessionError(owner, err);
        if (header.size_bytes != size or size > remaining.len) return sessionError(owner, error.InvalidOptions);
        applyProperty(owner.core, header, remaining[@sizeOf(c.ot_scene_property_update)..size]) catch |err| return sessionError(owner, err);
        out.* += 1;
        offset += size;
    }
    return c.OT_OK;
}

fn readProperty(comptime T: type, bytes: []const u8) T {
    var result: T = undefined;
    @memcpy(std.mem.asBytes(&result), bytes[0..@sizeOf(T)]);
    return result;
}

fn propertySize(fields: u32) !u32 {
    if (fields == c.OT_SCENE_PROPERTY_STYLE) return 40;
    if (fields == 0 or fields & ~(scene.paint_fields_all | c.OT_SCENE_PROPERTY_RESET_BORDER_CHARACTERS) != 0) return error.InvalidOptions;
    if (fields & c.OT_SCENE_PROPERTY_RESET_BORDER_CHARACTERS != 0 and fields & c.OT_SCENE_PROPERTY_BORDER_STYLE == 0) return error.InvalidOptions;
    if (fields & scene.paint_fields_all == scene.paint_fields_all) return c.OT_SCENE_PROPERTY_RECORD_MAX;
    var size: u32 = @sizeOf(c.ot_scene_property_update);
    inline for (scene.paint_fields, 0..) |name, index| {
        if (fields & (@as(u32, 1) << index) != 0) {
            const T = @FieldType(scene.Paint, name);
            size += if (T == bool) 4 else @sizeOf(T);
        }
    }
    return std.mem.alignForward(u32, size, 8);
}

fn applyProperty(core: *Context, header: c.ot_scene_property_update, payload: []const u8) !void {
    const handle = handleFromC(header.node);
    if (header.fields == c.OT_SCENE_PROPERTY_STYLE) {
        const style = readProperty(c.ot_scene_style_property, payload);
        if (style.reserved != 0) return error.InvalidOptions;
        return core.sceneSetStyleLocked(handle, style.group, style.kind, style.edge, style.unit, style.value, style.flags);
    }
    var paint: scene.Paint = .{};
    var offset: usize = 0;
    inline for (scene.paint_fields, 0..) |name, index| {
        if (header.fields & (@as(u32, 1) << index) != 0) {
            const T = @FieldType(scene.Paint, name);
            if (T == bool) {
                const value = readProperty(u32, payload[offset..]);
                if (value > 1) return error.InvalidOptions;
                @field(paint, name) = value == 1;
                offset += 4;
            } else {
                @field(paint, name) = readProperty(T, payload[offset..]);
                offset += @sizeOf(T);
            }
        }
    }
    for (payload[offset..]) |byte| if (byte != 0) return error.InvalidOptions;
    return core.scenePatchPaintLocked(handle, header.fields, paint);
}

pub fn ot_scene_set_surface(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, buffer_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const buffer = if (buffer_ptr) |ptr| handleFromC(ptr.*) else null;
    owner.core.sceneSetSurface(handleFromC(node.*), buffer) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_box_details(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_box_details, title_ptr: ?[*]const u8, title_bytes: u32, bottom_ptr: ?[*]const u8, bottom_bytes: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_box_details) or options.reserved != 0 or options.flags & ~@as(u32, 3) != 0) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if ((title_bytes != 0 and title_ptr == null) or (bottom_bytes != 0 and bottom_ptr == null)) return sessionError(owner, error.InvalidOptions);
    if (options.flags & 1 == 0) for (options.title_color) |channel| {
        if (channel != 0) return sessionError(owner, error.InvalidOptions);
    };
    if (options.flags & 2 == 0) {
        for (options.border_characters) |char| if (char != 0) return sessionError(owner, error.InvalidOptions);
    }
    owner.core.sceneSetBoxDetails(handleFromC(id.*), .{
        .title = if (title_ptr) |bytes| bytes[0..title_bytes] else "",
        .bottom_title = if (bottom_ptr) |bytes| bytes[0..bottom_bytes] else "",
        .title_alignment = options.title_alignment,
        .bottom_title_alignment = options.bottom_title_alignment,
        .title_color = if (options.flags & 1 != 0) options.title_color else null,
        .custom_border_chars = if (options.flags & 2 != 0) options.border_characters else null,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_box_sides(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_box_sides) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_box_sides)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    owner.core.sceneSetBoxSides(handleFromC(id.*), .{
        .style_sides = options.style_sides,
        .color_sides = options.color_sides,
        .styles = options.styles,
        .colors = .{ options.left_color, options.bottom_color, options.right_color, options.top_color },
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

test "Context Box details ABI validates records before publishing titles and styles" {
    var owner: ContextHandle = .{ .gpa = .init, .io_threaded = .init_single_threaded, .core = undefined, .owner_thread = std.Thread.getCurrentId() };
    defer owner.io_threaded.deinit();
    owner.core = try Context.init(std.testing.allocator, owner.io_threaded.io(), .{});
    defer owner.core.deinit() catch unreachable;
    const session_id = try owner.core.createSession(.{ .chunk_size = 4096 });
    try owner.core.attachSessionRenderer(session_id, 16, 5, .{});
    _ = try owner.core.sceneCreateNode(session_id, 0, 1);
    const box = try owner.core.sceneCreateNode(session_id, 1, 2);
    const id: c.ot_handle = .{ .context_id = box.context_id, .slot = box.slot, .generation = box.generation };
    var details = std.mem.zeroes(c.ot_scene_box_details);
    details.struct_size = @sizeOf(c.ot_scene_box_details);
    details.abi_version = c.OT_CONTEXT_ABI_VERSION;
    details.flags = 3;
    details.title_color = .{ 1, 2, 3, 255 };
    details.border_characters = @splat('+');
    var title = "owned".*;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_box_details(&owner, &id, &details, &title, title.len, null, 0));
    @memset(&title, 'x');
    const node = (try owner.core.raw().getRenderable(box)).scene_node.?;
    try std.testing.expectEqualStrings("owned", node.control.box.details.?.title);
    for (0..7) |field| {
        var invalid = details;
        switch (field) {
            0 => invalid.flags = 4,
            1 => invalid.title_alignment = 3,
            2 => invalid.bottom_title_alignment = 3,
            3 => invalid.title_color[0] = 256,
            4 => invalid.border_characters[0] = 0x4e16,
            // A color or border characters without its flag.
            5 => invalid.flags = 2,
            6 => invalid.flags = 1,
            else => unreachable,
        }
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_box_details(&owner, &id, &invalid, "new", 3, null, 0));
        try std.testing.expectEqualStrings("owned", node.control.box.details.?.title);
    }
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_box_details(&owner, &id, &details, null, 1, null, 0));
    const reset = c.OT_SCENE_PROPERTY_BORDER | c.OT_SCENE_PROPERTY_BORDER_STYLE | c.OT_SCENE_PROPERTY_RESET_BORDER_CHARACTERS;
    try std.testing.expectError(error.InvalidOptions, owner.core.scenePatchPaint(box, reset, .{ .borderStyle = 4, .borderSides = 15 }));
    try std.testing.expect(node.control.box.details.?.custom_border_chars != null);
    try owner.core.scenePatchPaint(box, reset, .{ .borderStyle = 2, .borderSides = 15 });
    try std.testing.expect(node.control.box.details.?.custom_border_chars == null);
    try std.testing.expectEqualStrings("owned", node.control.box.details.?.title);
    // Side records name their colors; the scene keeps them in OT_BORDER_* bit order.
    var sides = std.mem.zeroes(c.ot_scene_box_sides);
    sides.struct_size = @sizeOf(c.ot_scene_box_sides);
    sides.abi_version = c.OT_CONTEXT_ABI_VERSION;
    sides.style_sides = c.OT_BORDER_TOP | c.OT_BORDER_LEFT;
    sides.color_sides = c.OT_BORDER_ALL;
    sides.styles = .{ 3, 0, 0, 1 };
    sides.left_color = .{ 1, 0, 0, 255 };
    sides.bottom_color = .{ 2, 0, 0, 255 };
    sides.right_color = .{ 3, 0, 0, 255 };
    sides.top_color = .{ 4, 0, 0, 255 };
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_box_sides(&owner, &id, &sides));
    const accepted = node.control.box.sides.?.*;
    try std.testing.expectEqual([4]u32{ 3, 0, 0, 1 }, accepted.styles);
    for (accepted.colors, 1..) |color, red| try std.testing.expectEqual(@as(u16, @intCast(red)), color[0]);
    sides.styles[1] = 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_box_sides(&owner, &id, &sides));
}

pub fn ot_scene_set_viewport(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, viewport_ptr: ?*const c.ot_handle) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const viewport = if (viewport_ptr) |ptr| handleFromC(ptr.*) else null;
    owner.core.sceneSetViewport(handleFromC(node.*), viewport) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_scroll(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_scroll_options) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_scroll_options) or options.culling > 1 or
        options.fills > c.OT_SCENE_SCROLL_FILL_WRAPPER | c.OT_SCENE_SCROLL_FILL_VIEWPORT | c.OT_SCENE_SCROLL_FILL_CONTENT) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    var bars: [2]scene.ScrollBarOptions = undefined;
    for (&bars, options.bars) |*bar, record| {
        if (record.reserved != 0 or record.placement > c.OT_SCENE_SCROLL_BAR_OVERLAY or record.arrows > 1) return sessionError(owner, error.InvalidOptions);
        bar.* = .{
            .policy = record.policy,
            .overlay = record.placement == c.OT_SCENE_SCROLL_BAR_OVERLAY,
            .thickness = record.thickness,
            .gap = record.gap,
            .arrows = record.arrows == 1,
            .foreground = record.track_foreground,
            .background = record.track_background,
        };
    }
    var fills: [3]?@import("ansi.zig").RGBA = undefined;
    for (&fills, [_][4]u16{ options.wrapper_background, options.viewport_background, options.content_background }, 0..) |*fill, rgba, index| {
        fill.* = if (options.fills & (@as(u32, 1) << @intCast(index)) != 0) rgba else null;
    }
    owner.core.sceneSetScroll(handleFromC(node.*), .{
        .axes = options.axes,
        .follow = options.follow,
        .culling = options.culling == 1,
        .padding = options.padding,
        .fills = fills,
        .bars = bars,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_scroll_arrow(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, axis: u32, end: u32, options_ptr: ?*const c.ot_scene_arrow_options, text_ptr: ?[*]const u8, byte_count: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_arrow_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (text_ptr == null and byte_count != 0) return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetScrollArrow(handleFromC(node.*), axis, end, .{
        .direction = options.direction,
        .attributes = options.attributes,
        .foreground = options.foreground,
        .background = options.background,
        .text = if (text_ptr) |bytes| bytes[0..byte_count] else null,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

fn checkScrollOutput(owner: *ContextHandle, out: *const c.ot_scene_scroll_state) ?c.ot_status {
    if (out.struct_size != @sizeOf(c.ot_scene_scroll_state)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    return null;
}

pub fn ot_scene_scroll_to(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, x: f64, y: f64, flags: u32, out_ptr: ?*c.ot_scene_scroll_state) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (flags > c.OT_SCENE_SCROLL_RELATIVE_X | c.OT_SCENE_SCROLL_RELATIVE_Y | c.OT_SCENE_SCROLL_REAPPLY) return sessionError(owner, error.InvalidOptions);
    if (out_ptr) |out| if (checkScrollOutput(owner, out)) |rejected| return rejected;
    const report = owner.core.sceneScrollTo(handleFromC(node.*), .{ x, y }, .{ flags & c.OT_SCENE_SCROLL_RELATIVE_X != 0, flags & c.OT_SCENE_SCROLL_RELATIVE_Y != 0 }, flags & c.OT_SCENE_SCROLL_REAPPLY != 0) catch |err| return sessionError(owner, err);
    if (out_ptr) |out| out.* = report;
    return c.OT_OK;
}

pub fn ot_scene_scroll_request(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, kind: u32, target_ptr: ?*const c.ot_handle, alignment: u32, inset: u32, out_ptr: ?*c.ot_scene_scroll_state) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out_ptr) |out| if (checkScrollOutput(owner, out)) |rejected| return rejected;
    const target = if (target_ptr) |ptr| handleFromC(ptr.*) else null;
    const report = owner.core.sceneScrollRequest(handleFromC(node.*), kind, target, alignment, inset) catch |err| return sessionError(owner, err);
    if (out_ptr) |out| out.* = report;
    return c.OT_OK;
}

pub fn ot_scene_get_scroll(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, out_ptr: ?*c.ot_scene_scroll_state) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (checkScrollOutput(owner, out)) |rejected| return rejected;
    out.* = owner.core.sceneGetScroll(handleFromC(node.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_focus(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, focused: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (focused > 1) return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetFocus(handleFromC(node.*), focused == 1) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_get_layout(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, observation: u32, out_ptr: ?*c.ot_scene_layout) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_layout)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const result = (switch (observation) {
        c.OT_LAYOUT_PUBLIC => owner.core.sceneGetLayout(handleFromC(id.*), false),
        c.OT_LAYOUT_YOGA => owner.core.sceneGetLayout(handleFromC(id.*), true),
        c.OT_LAYOUT_PAINT, c.OT_LAYOUT_CONTENT => owner.core.sceneGetPaintLayout(handleFromC(id.*), observation == c.OT_LAYOUT_CONTENT),
        else => return sessionError(owner, error.InvalidOptions),
    }) catch |err| return sessionError(owner, err);
    out.* = sceneLayoutToC(result);
    return c.OT_OK;
}

fn sceneLayoutToC(layout: scene.Layout) c.ot_scene_layout {
    return .{
        .struct_size = @sizeOf(c.ot_scene_layout),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .left = layout.left,
        .top = layout.top,
        .right = layout.right,
        .bottom = layout.bottom,
        .width = layout.width,
        .height = layout.height,
        .screen_x = layout.screenX,
        .screen_y = layout.screenY,
    };
}

pub fn ot_scene_set_slider(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_slider_options) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_slider_options) or options.reserved != 0) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    owner.core.sceneSetSlider(handleFromC(node.*), .{
        .orientation = options.orientation,
        .min = options.min,
        .max = options.max,
        .value = options.value,
        .viewport_size = options.viewport_size,
        .foreground = options.foreground,
        .background = options.background,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_get_slider_thumb(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, out_ptr: ?*c.ot_scene_slider_thumb) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_slider_thumb)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const thumb = owner.core.sceneGetSliderThumb(handleFromC(node.*)) catch |err| return sessionError(owner, err);
    out.* = .{ .struct_size = @sizeOf(c.ot_scene_slider_thumb), .abi_version = c.OT_CONTEXT_ABI_VERSION, .size = thumb.size, .start = thumb.start };
    return c.OT_OK;
}

pub fn ot_scene_set_arrow(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_arrow_options, text_ptr: ?[*]const u8, byte_count: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_arrow_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (text_ptr == null and byte_count != 0) return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetArrow(handleFromC(node.*), .{
        .direction = options.direction,
        .attributes = options.attributes,
        .foreground = options.foreground,
        .background = options.background,
        .text = if (text_ptr) |ptr| ptr[0..byte_count] else null,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_text(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, bytes_ptr: ?[*]const u8, byte_count: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (byte_count != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    owner.core.sceneSetText(handleFromC(node.*), bytes) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_styled_text(
    context: ?*ContextHandle,
    node_ptr: ?*const c.ot_handle,
    bytes_ptr: ?[*]const u8,
    byte_count: u32,
    chunks_ptr: ?[*]const c.ot_styled_text_chunk,
    chunk_count: u32,
    urls_ptr: ?[*]const u8,
    url_byte_count: u32,
) callconv(.c) c.ot_status {
    return setStyledText(false, context, node_ptr, bytes_ptr, byte_count, chunks_ptr, chunk_count, urls_ptr, url_byte_count);
}

pub fn setStyledText(
    comptime shared: bool,
    context: ?*ContextHandle,
    node_ptr: ?*const c.ot_handle,
    bytes_ptr: ?[*]const u8,
    byte_count: u32,
    chunks_ptr: ?[*]const c.ot_styled_text_chunk,
    chunk_count: u32,
    urls_ptr: ?[*]const u8,
    url_byte_count: u32,
) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    if ((byte_count != 0 and bytes_ptr == null) or (chunk_count != 0 and chunks_ptr == null) or
        (url_byte_count != 0 and urls_ptr == null) or (!shared and chunk_count > byte_count)) return sessionError(owner, error.InvalidOptions);
    const bytes = if (bytes_ptr) |ptr| ptr[0..byte_count] else &.{};
    const urls = if (urls_ptr) |ptr| ptr[0..url_byte_count] else &.{};
    const records = if (chunks_ptr) |ptr| ptr[0..chunk_count] else &.{};
    const chunks = owner.core.allocator.alloc(@import("context.zig").StyledTextChunk, chunk_count) catch |err| return sessionError(owner, err);
    defer owner.core.allocator.free(chunks);
    for (records, chunks) |record, *chunk| {
        chunk.* = styledTextChunkFromC(record, urls) catch |err| return sessionError(owner, err);
    }
    if (shared) {
        owner.core.textBufferSetStyledText(handleFromC(node.*), bytes, chunks) catch |err| return sessionError(owner, err);
    } else {
        owner.core.sceneSetStyledText(handleFromC(node.*), bytes, chunks) catch |err| return sessionError(owner, err);
    }
    return c.OT_OK;
}

pub fn styledTextChunkFromC(record: c.ot_styled_text_chunk, urls: []const u8) !@import("context.zig").StyledTextChunk {
    const flags: u32 = c.OT_SCENE_TEXT_FOREGROUND | c.OT_SCENE_TEXT_BACKGROUND | c.OT_SCENE_TEXT_LINK;
    if (record.struct_size != @sizeOf(c.ot_styled_text_chunk)) return error.InvalidOptions;
    if (record.abi_version != c.OT_CONTEXT_ABI_VERSION) return error.UnsupportedVersion;
    if (record.reserved != 0 or record.flags & ~flags != 0 or
        record.link_offset > urls.len or record.link_byte_count > urls.len - record.link_offset or
        (record.flags & c.OT_SCENE_TEXT_LINK == 0 and (record.link_offset != 0 or record.link_byte_count != 0))) return error.InvalidOptions;
    return .{
        .byte_count = record.byte_count,
        .foreground = if (record.flags & c.OT_SCENE_TEXT_FOREGROUND != 0) record.foreground else null,
        .background = if (record.flags & c.OT_SCENE_TEXT_BACKGROUND != 0) record.background else null,
        .attributes = record.attributes,
        .link_url = if (record.flags & c.OT_SCENE_TEXT_LINK != 0) urls[record.link_offset..][0..record.link_byte_count] else null,
    };
}

pub fn ot_scene_set_text_options(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_text_options) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_text_options) or options.truncate > 1 or options.tab_color_set > 1) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (options.tab_color_set == 0) for (options.tab_color) |channel| {
        if (channel != 0) return sessionError(owner, error.InvalidOptions);
    };
    const wrap_mode: @import("text-buffer-view.zig").WrapMode = switch (options.wrap_mode) {
        c.OT_SCENE_WRAP_NONE => .none,
        c.OT_SCENE_WRAP_CHAR => .char,
        c.OT_SCENE_WRAP_WORD => .word,
        else => return sessionError(owner, error.InvalidOptions),
    };
    const text_align: @import("text-buffer-view.zig").TextAlign = switch (options.text_align) {
        c.OT_SCENE_ALIGN_LEFT => .left,
        c.OT_SCENE_ALIGN_CENTER => .center,
        c.OT_SCENE_ALIGN_RIGHT => .right,
        else => return sessionError(owner, error.InvalidOptions),
    };
    owner.core.sceneSetTextOptions(handleFromC(node.*), .{
        .foreground = options.foreground,
        .background = options.background,
        .attributes = options.attributes,
        .wrap_mode = wrap_mode,
        .text_align = text_align,
        .truncate = options.truncate == 1,
        .first_line_offset = options.first_line_offset,
        .scroll_x = options.scroll_x,
        .scroll_y = options.scroll_y,
        .tab_indicator = if (options.tab_indicator != 0) options.tab_indicator else null,
        .tab_color = if (options.tab_color_set == 1) options.tab_color else null,
    }) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_set_text_selection(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_text_selection_options, out_changed_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_changed_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_text_selection_options)) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const bg = c.OT_SCENE_TEXT_SELECTION_BACKGROUND;
    const fg = c.OT_SCENE_TEXT_SELECTION_FOREGROUND;
    if (options.reserved != 0 or options.flags & ~@as(u32, bg | fg) != 0) return sessionError(owner, error.InvalidOptions);
    if (options.flags & bg == 0) for (options.background) |channel| {
        if (channel != 0) return sessionError(owner, error.InvalidOptions);
    };
    if (options.flags & fg == 0) for (options.foreground) |channel| {
        if (channel != 0) return sessionError(owner, error.InvalidOptions);
    };
    const changed = owner.core.sceneSetTextSelection(handleFromC(node.*), .{
        .operation = options.operation,
        .behavior = options.behavior,
        .anchor_x = options.anchor_x,
        .anchor_y = options.anchor_y,
        .focus_x = options.focus_x,
        .focus_y = options.focus_y,
        .background = if (options.flags & bg != 0) options.background else null,
        .foreground = if (options.flags & fg != 0) options.foreground else null,
    }) catch |err| return sessionError(owner, err);
    out.* = @intFromBool(changed);
    return c.OT_OK;
}

pub fn ot_scene_get_text_selection(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, out_packed_ptr: ?*u64) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_packed_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = owner.core.sceneGetTextSelection(handleFromC(node.*)) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_get_selected_text(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, bytes_ptr: ?[*]u8, capacity: u32, out_count_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_count_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (capacity != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const bytes: []u8 = if (bytes_ptr) |ptr| ptr[0..capacity] else &.{};
    out.* = owner.core.sceneGetSelectedText(handleFromC(node.*), bytes) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_get_text(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, bytes_ptr: ?[*]u8, capacity: u32, out_count_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_count_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (capacity != 0 and bytes_ptr == null) return sessionError(owner, error.InvalidOptions);
    const bytes: []u8 = if (bytes_ptr) |ptr| ptr[0..capacity] else &.{};
    const count = owner.core.sceneGetText(handleFromC(node.*), bytes) catch |err| return sessionError(owner, err);
    out.* = count;
    return c.OT_OK;
}

pub fn ot_scene_get_text_info(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, out_ptr: ?*c.ot_scene_text_info) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_text_info)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const info = owner.core.sceneGetTextInfo(handleFromC(node.*)) catch |err| return sessionError(owner, err);
    out.* = .{
        .struct_size = @sizeOf(c.ot_scene_text_info),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .byte_count = info.byte_count,
        .text_length = info.text_length,
        .line_count = info.line_count,
        .virtual_line_count = info.virtual_line_count,
        .width_cols_max = info.width_cols_max,
        .reserved = 0,
    };
    return c.OT_OK;
}

pub fn ot_scene_get_text_lines(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, first_line: u32, lines_ptr: ?[*]c.ot_scene_text_line, capacity: u32, out_count_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_count_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (capacity != 0 and lines_ptr == null) return sessionError(owner, error.InvalidOptions);
    const lines: []@import("scene.zig").TextLine = if (lines_ptr) |ptr| @as([*]@import("scene.zig").TextLine, @ptrCast(ptr))[0..capacity] else &.{};
    const count = owner.core.sceneGetTextLines(handleFromC(node.*), first_line, lines) catch |err| return sessionError(owner, err);
    out.* = count;
    return c.OT_OK;
}

pub fn ot_scene_get_text_byte_at(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, x: i32, y: i32, out_byte_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sceneReadStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_byte_ptr orelse return sessionError(owner, error.InvalidOptions);
    const byte = owner.core.sceneGetTextByteAt(handleFromC(node.*), x, y) catch |err| return sessionError(owner, err);
    out.* = byte orelse std.math.maxInt(u32);
    return c.OT_OK;
}

pub fn ot_scene_set_hooks(context: ?*ContextHandle, node_ptr: ?*const c.ot_handle, options_ptr: ?*const c.ot_scene_hooks) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const node = node_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (options.struct_size != @sizeOf(c.ot_scene_hooks) or options.reserved != 0) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    owner.core.sceneSetHooks(handleFromC(node.*), options.flags, options.generation, options.initial_width, options.initial_height) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn frameRequestFromC(record: c.ot_scene_frame_request) !scene.FrameRequest {
    if (record.struct_size != @sizeOf(c.ot_scene_frame_request) or record.reserved[0] != 0 or record.reserved[1] != 0) return error.InvalidOptions;
    if (record.abi_version != c.OT_CONTEXT_ABI_VERSION) return error.UnsupportedVersion;
    return .{
        .session = handleFromC(record.session),
        .root = handleFromC(record.root),
        .node = handleFromC(record.node),
        .frame_id = record.frame_id,
        .request_id = record.request_id,
        .layout_epoch = record.layout_epoch,
        .hook_generation = record.hook_generation,
        .kind = record.kind,
        .num = record.num,
        .width = record.width,
        .height = record.height,
    };
}

fn frameRequestToC(result: scene.FrameRequest) c.ot_scene_frame_request {
    return .{
        .struct_size = @sizeOf(c.ot_scene_frame_request),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .session = handleToC(result.session),
        .root = handleToC(result.root),
        .node = handleToC(result.node),
        .frame_id = result.frame_id,
        .request_id = result.request_id,
        .layout_epoch = result.layout_epoch,
        .hook_generation = result.hook_generation,
        .kind = result.kind,
        .num = result.num,
        .width = result.width,
        .height = result.height,
        .reserved = .{ 0, 0 },
    };
}

pub fn ot_scene_frame_step_with_geometry(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, previous_ptr: ?*const c.ot_scene_frame_request, options_ptr: ?*const c.ot_scene_frame_options, recording_ptr: ?[*]const u8, recording_len: u32, out_ptr: ?*c.ot_scene_frame_request, geometry_ptr: ?*c.ot_scene_frame_geometry) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const geometry = geometry_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (geometry.struct_size != @sizeOf(c.ot_scene_frame_geometry) or geometry.reserved != 0) return sessionError(owner, error.InvalidOptions);
    if (geometry.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const options = options_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_frame_request) or out.reserved[0] != 0 or out.reserved[1] != 0) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const previous = if (previous_ptr) |record| frameRequestFromC(record.*) catch |err| return sessionError(owner, err) else null;
    if (recording_len != 0 and recording_ptr == null) return sessionError(owner, error.InvalidOptions);
    const recording: ?[]const u8 = if (previous != null and previous.?.kind == c.OT_SCENE_FRAME_RECORD)
        if (recording_ptr) |bytes| bytes[0..recording_len] else &.{}
    else if (recording_ptr != null) return sessionError(owner, error.InvalidOptions) else null;
    if (options.struct_size != @sizeOf(c.ot_scene_frame_options) or options.preserve_unwritten > 1 or options.use_mouse > 1) return sessionError(owner, error.InvalidOptions);
    if (options.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const result = owner.core.sceneFrameStepWithRecording(handleFromC(id.*), previous, .{
        .background = options.background,
        .use_mouse = options.use_mouse == 1,
        .excluded_hit_num = options.excluded_hit_num,
        .max_layout_rounds = options.max_layout_rounds,
        .max_host_requests = options.max_host_requests,
        .preserve_unwritten = options.preserve_unwritten == 1,
    }, recording) catch |err| return sessionError(owner, err);
    out.* = frameRequestToC(result);
    geometry.* = std.mem.zeroes(c.ot_scene_frame_geometry);
    geometry.struct_size = @sizeOf(c.ot_scene_frame_geometry);
    geometry.abi_version = c.OT_CONTEXT_ABI_VERSION;
    if (result.kind == c.OT_SCENE_FRAME_DONE or result.kind == c.OT_SCENE_FRAME_RECORD) return c.OT_OK;
    const node = result.node;
    // Public observations advance during refresh, after the ticket is created.
    if (owner.core.sceneGetPaintLayout(node, false)) |layout| {
        geometry.paint = sceneLayoutToC(layout);
        geometry.flags |= c.OT_SCENE_GEOMETRY_PAINT;
    } else |_| {}
    if (owner.core.sceneGetLayout(node, false)) |layout| {
        geometry.public_layout = sceneLayoutToC(layout);
        geometry.flags |= c.OT_SCENE_GEOMETRY_PUBLIC;
    } else |_| {}
    return c.OT_OK;
}

pub fn ot_scene_frame_get_paint_slots(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, request_ptr: ?*const c.ot_scene_frame_request, slots_ptr: ?[*]c.ot_scene_paint_slot, capacity: u32, out_count_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const request = request_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out_count = out_count_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (capacity != 0 and slots_ptr == null) return sessionError(owner, error.InvalidOptions);
    const frame = frameRequestFromC(request.*) catch |err| return sessionError(owner, err);
    const slots = owner.core.sceneFramePaintSlots(handleFromC(id.*), frame) catch |err| return sessionError(owner, err);
    for (slots, 0..) |slot, index| {
        if (index == capacity) break;
        slots_ptr.?[index] = .{
            .node = handleToC(slot.node),
            .hook_generation = slot.hook_generation,
            .num = slot.num,
            .hooks = slot.hooks,
            .clip_x = slot.clip.x,
            .clip_y = slot.clip.y,
            .clip_width = slot.clip.width,
            .clip_height = slot.clip.height,
            .opacity = slot.opacity,
            .flags = c.OT_SCENE_GEOMETRY_PAINT | if (slot.public_layout != null) c.OT_SCENE_GEOMETRY_PUBLIC else 0,
            .paint = sceneLayoutToC(slot.layout),
            .public_layout = if (slot.public_layout) |layout| sceneLayoutToC(layout) else std.mem.zeroes(c.ot_scene_layout),
        };
    }
    out_count.* = @intCast(slots.len);
    return c.OT_OK;
}

pub fn ot_scene_frame_cancel(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, frame_id: u64) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneFrameCancel(handleFromC(id.*), frame_id) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_frame_acquire_buffer_lease(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    frame_ptr: ?*const c.ot_scene_frame_request,
    which: u32,
    out_snapshot_ptr: ?*c.ot_buffer_lease_snapshot,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const record = frame_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_snapshot_ptr orelse return sessionError(owner, error.InvalidOptions);
    const frame = frameRequestFromC(record.*) catch |err| return sessionError(owner, err);
    if (out.struct_size != @sizeOf(c.ot_buffer_lease_snapshot)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (out.reserved != 0) return sessionError(owner, error.InvalidOptions);
    const target: @import("context.zig").RendererBuffer = switch (which) {
        c.OT_SESSION_BUFFER_CURRENT => .current,
        c.OT_SESSION_BUFFER_NEXT => .next,
        else => return sessionError(owner, error.InvalidOptions),
    };
    const lease = owner.core.sceneFrameAcquireBufferLease(handleFromC(id.*), frame, target) catch |err| return sessionError(owner, err);
    return writeBufferLeaseSnapshot(owner, lease, out);
}

pub fn ot_scene_frame_draw_buffer(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, frame_ptr: ?*const c.ot_scene_frame_request, source_ptr: ?*const c.ot_handle, x: i32, y: i32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const record = frame_ptr orelse return sessionError(owner, error.InvalidOptions);
    const source = source_ptr orelse return sessionError(owner, error.InvalidOptions);
    const frame = frameRequestFromC(record.*) catch |err| return sessionError(owner, err);
    owner.core.sceneFrameDrawBuffer(handleFromC(id.*), frame, handleFromC(source.*), x, y) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_frame_commit(
    context: ?*ContextHandle,
    session_ptr: ?*const c.ot_handle,
    frame_ptr: ?*const c.ot_scene_frame_request,
    force: u32,
    out_status_ptr: ?*u32,
) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const record = frame_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_status_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (force > 1) return sessionError(owner, error.InvalidOptions);
    const frame = frameRequestFromC(record.*) catch |err| return sessionError(owner, err);
    const result = owner.core.sceneFrameCommit(handleFromC(id.*), frame, force == 1) catch |err| return sessionError(owner, err);
    out.* = renderStatusToC(result);
    return c.OT_OK;
}

pub fn ot_scene_paint(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, background_ptr: ?*const [4]u16, use_mouse: u32, excluded_hit_num: u32, out_ptr: ?*c.ot_scene_frame_request) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const background = background_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_frame_request) or out.reserved[0] != 0 or out.reserved[1] != 0) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    if (use_mouse > 1) return sessionError(owner, error.InvalidOptions);
    const result = owner.core.scenePaint(handleFromC(id.*), background.*, use_mouse == 1, excluded_hit_num) catch |err| return sessionError(owner, err);
    out.* = frameRequestToC(result);
    return c.OT_OK;
}

pub fn ot_scene_hit_test(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, x: i32, y: i32, out_ptr: ?*u32) callconv(.c) c.ot_status {
    return ot_scene_hit_test_excluding(context, session_ptr, x, y, 0, out_ptr);
}

pub fn ot_scene_hit_test_excluding(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, x: i32, y: i32, excluded_num: u32, out_ptr: ?*u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    out.* = owner.core.sceneHitTestExcluding(handleFromC(id.*), x, y, excluded_num) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_get_stats(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, out_ptr: ?*c.ot_scene_stats) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_stats)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const result = owner.core.sceneGetStats(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = .{
        .struct_size = @sizeOf(c.ot_scene_stats),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .last_frame_time = result.lastFrameTime,
        .average_frame_time = result.averageFrameTime,
        .render_time = result.renderTime orelse 0,
        .stdout_write_time = result.outputWriteTime orelse 0,
        .frame_count = result.frameCount,
        .cells_updated = result.cellsUpdated,
        .average_cells_updated = result.averageCellsUpdated,
        .render_time_valid = @intFromBool(result.renderTime != null),
        .stdout_write_time_valid = @intFromBool(result.outputWriteTime != null),
    };
    // The header names each work field after its FrameWork field.
    inline for (@typeInfo(@TypeOf(result.frameWork)).@"struct".field_names) |name| @field(out, name) = @field(result.frameWork, name);
    return c.OT_OK;
}

pub fn ot_scene_set_debug_flags(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, flags: u32) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    owner.core.sceneSetDebugFlags(handleFromC(id.*), flags) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn ot_scene_get_cursor_state(context: ?*ContextHandle, session_ptr: ?*const c.ot_handle, out_ptr: ?*c.ot_scene_cursor_state) callconv(.c) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const id = session_ptr orelse return sessionError(owner, error.InvalidOptions);
    const out = out_ptr orelse return sessionError(owner, error.InvalidOptions);
    if (out.struct_size != @sizeOf(c.ot_scene_cursor_state)) return sessionError(owner, error.InvalidOptions);
    if (out.abi_version != c.OT_CONTEXT_ABI_VERSION) return sessionError(owner, error.UnsupportedVersion);
    const result = owner.core.sceneGetCursorState(handleFromC(id.*)) catch |err| return sessionError(owner, err);
    out.* = .{
        .struct_size = @sizeOf(c.ot_scene_cursor_state),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .x = result.x,
        .y = result.y,
        .visible = @intFromBool(result.visible),
        .style = result.style,
        .blinking = @intFromBool(result.blinking),
        .reserved = 0,
        .r = result.color[0],
        .g = result.color[1],
        .b = result.color[2],
        .a = result.color[3],
    };
    return c.OT_OK;
}

pub fn sessionContextStatus(context: ?*ContextHandle) c.ot_status {
    const owner = context orelse return c.OT_INVALID_ARGUMENT;
    if (owner.owner_thread != std.Thread.getCurrentId()) return c.OT_WRONG_THREAD;
    if (owner.core.closing or owner.core.mutating) return sessionError(owner, error.ContextBusy);
    return c.OT_OK;
}

fn sceneReadStatus(context: ?*ContextHandle) c.ot_status {
    const owner = context orelse return c.OT_INVALID_ARGUMENT;
    if (owner.owner_thread != std.Thread.getCurrentId()) return c.OT_WRONG_THREAD;
    owner.core.checkSceneRead() catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn handleFromC(value: c.ot_handle) ObjectHandle {
    return .{ .context_id = value.context_id, .slot = value.slot, .generation = value.generation };
}

pub fn handleToC(value: ObjectHandle) c.ot_handle {
    return .{ .context_id = value.context_id, .slot = value.slot, .generation = value.generation };
}

pub fn sessionError(owner: *ContextHandle, err: anyerror) c.ot_status {
    const status: c.ot_status = switch (err) {
        error.InvalidOptions, error.Invalid, error.InvalidValue, error.InvalidDimensions, error.BufferTooSmall, error.IncompatibleOutput, error.InvalidClock, error.InvalidBudget => c.OT_INVALID_ARGUMENT,
        error.InvalidUnicode, error.TextLimit, error.InvalidCursor, error.InvalidIndex, error.InvalidId => c.OT_INVALID_ARGUMENT,
        error.YogaInvalidArgument, error.SceneAlreadyAttached => c.OT_INVALID_ARGUMENT,
        error.SceneNotAttached => c.OT_INVALID_PHASE,
        error.YogaDepthLimit => c.OT_OBJECT_LIMIT,
        error.YogaBusy => c.OT_CONTEXT_BUSY,
        error.UnsupportedVersion => c.OT_UNSUPPORTED_VERSION,
        error.OutOfMemory => c.OT_OUT_OF_MEMORY,
        error.ContextBusy, error.ContextClosed => c.OT_CONTEXT_BUSY,
        error.WrongContext => c.OT_WRONG_CONTEXT,
        error.WrongKind => c.OT_WRONG_KIND,
        error.StaleHandle => c.OT_STALE_HANDLE,
        error.WrongSession => c.OT_WRONG_SESSION,
        error.NoSpace, error.MaxBytes, error.ResponseOverflow => c.OT_OUTPUT_BACKPRESSURE,
        error.SessionClosed, error.SessionCancelled => c.OT_SESSION_CLOSED,
        error.Busy, error.PresentationPending, error.SplitRenderPending => c.OT_OUTPUT_BUSY,
        error.StaleRequest, error.InvalidTicket => c.OT_STALE_OUTPUT,
        error.SessionFailed, error.PresentationFailed => c.OT_OUTPUT_FAILED,
        error.ObjectLimit, error.RequestLimit, error.TrackerLimit, error.LayerLimit, error.GroupSetLimit => c.OT_OBJECT_LIMIT,
        error.RendererAlreadyAttached => c.OT_RENDERER_ATTACHED,
        error.RendererNotAttached => c.OT_RENDERER_NOT_ATTACHED,
        error.InvalidTerminalState, error.TerminalInactive => c.OT_INVALID_PHASE,
        error.ControlPacketTooLarge => c.OT_CONTROL_PACKET_LIMIT,
        error.LeaseLimit => c.OT_LEASE_LIMIT,
        error.LeaseBytesLimit => c.OT_LEASE_BYTES_LIMIT,
        error.StaleLease => c.OT_STALE_LEASE,
        error.UnsupportedResource, error.Unsupported => c.OT_UNSUPPORTED_RESOURCE,
        error.StaleFrame => c.OT_STALE_FRAME,
        error.LayoutLimit => c.OT_LAYOUT_LIMIT,
        error.FrameBusy => c.OT_FRAME_BUSY,
        error.FrameRequestLimit => c.OT_FRAME_REQUEST_LIMIT,
        else => c.OT_INTERNAL_ERROR,
    };
    owner.last_error = status;
    return status;
}

/// Shared body of the typed ot_*_destroy exports. The kind check keeps one
/// export from destroying an object of another kind.
pub fn destroyKind(context: ?*ContextHandle, id: ?*const c.ot_handle, kind: ObjectKind) c.ot_status {
    const status = sessionContextStatus(context);
    if (status != c.OT_OK) return status;
    const owner = context.?;
    const handle = handleFromC((id orelse return sessionError(owner, error.InvalidOptions)).*);
    const actual = owner.core.objects.getKind(handle) catch |err| return sessionError(owner, err);
    if (actual != kind) return sessionError(owner, error.WrongKind);
    owner.core.destroy(handle) catch |err| return sessionError(owner, err);
    return c.OT_OK;
}

pub fn createTestContext(options: struct { object_capacity: u32, render_cells_max: u32 }) !*ContextHandle {
    var config = std.mem.zeroes(c.ot_context_options);
    config.struct_size = @sizeOf(c.ot_context_options);
    config.abi_version = c.OT_CONTEXT_ABI_VERSION;
    config.object_capacity = options.object_capacity;
    config.render_cells_max = options.render_cells_max;
    var context: ?*ContextHandle = null;
    try std.testing.expectEqual(c.OT_OK, ot_context_create(&config, &context));
    return context.?;
}

test "Context link URL ABI copies interned URLs and rejects unknown ids" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 4 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const url = "https://example.com/link";
    const id = try context.?.core.links.acquire(url);
    var count: u32 = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_context_get_link_url(null, id, null, 0, &count));
    try std.testing.expectEqual(@as(u32, 99), count);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_context_get_link_url(context, id, null, 1, &count));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_context_get_link_url(context, id, null, 0, null));
    try std.testing.expectEqual(c.OT_OK, ot_context_get_link_url(context, id, null, 0, &count));
    try std.testing.expectEqual(@as(u32, url.len), count);
    var too_small: [3]u8 = undefined;
    count = 99;
    try std.testing.expectEqual(
        c.OT_INVALID_ARGUMENT,
        ot_context_get_link_url(context, id, &too_small, too_small.len, &count),
    );
    try std.testing.expectEqual(@as(u32, 99), count);
    var output: [64]u8 = undefined;
    @memset(&output, 'x');
    try std.testing.expectEqual(c.OT_OK, ot_context_get_link_url(context, id, &output, output.len, &count));
    try std.testing.expectEqual(@as(u32, url.len), count);
    try std.testing.expectEqualStrings(url, output[0..url.len]);
    const released = try context.?.core.links.acquire("https://released.invalid");
    try context.?.core.links.decref(released);
    count = 99;
    for ([_]u32{ 0, released, id | 1 << 24 }) |invalid_id| {
        try std.testing.expectEqual(
            c.OT_INVALID_ARGUMENT,
            ot_context_get_link_url(context, invalid_id, &output, output.len, &count),
        );
        try std.testing.expectEqual(@as(u32, 99), count);
    }
    context.?.core.mutating = true;
    defer context.?.core.mutating = false;
    try std.testing.expectEqual(
        c.OT_CONTEXT_BUSY,
        ot_context_get_link_url(context, id, &output, output.len, &count),
    );
}

test "Context synchronous text drawing ABI validates sources and frame records before painting" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 8, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const core = context.?.core;
    const session = try core.createSession(.{});
    try core.attachSessionRenderer(session, 4, 1, .{ .remote_mode = .remote });
    _ = try core.sceneCreateNode(session, 0, 1);
    const node = try core.sceneCreateNode(session, 2, 2);
    try core.sceneSetText(node, "text");
    const edit = try core.createEditBuffer(.unicode);
    const view = try core.createEditorView(edit, 4, 1);
    try core.editSetText(edit, "text", false);
    const target = handleToC(try core.createBuffer(4, 1, .{}));
    const buffer = try core.raw().getBuffer(handleFromC(target));
    inline for ([_]bool{ false, true }) |is_editor| {
        const draw = if (is_editor) ot_buffer_draw_editor_view else ot_buffer_draw_scene_body;
        const source = handleToC(if (is_editor) view else node);
        buffer.clear(@splat(0), null);
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, draw(null, &target, null, &source, 0, 0));
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, draw(context, null, null, &source, 0, 0));
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, draw(context, &target, null, null, 0, 0));
        try std.testing.expectEqual(c.OT_WRONG_KIND, draw(context, &target, null, &target, 0, 0));
        var frame = std.mem.zeroes(c.ot_scene_frame_request);
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, draw(context, &target, &frame, &source, 0, 0));
        frame.struct_size = @sizeOf(c.ot_scene_frame_request);
        frame.abi_version = c.OT_CONTEXT_ABI_VERSION + 1;
        try std.testing.expectEqual(c.OT_UNSUPPORTED_VERSION, draw(context, &target, &frame, &source, 0, 0));
        try std.testing.expectEqual(@as(u32, ' '), buffer.get(0, 0).?.char);
        try std.testing.expectEqual(c.OT_OK, draw(context, &target, null, &source, 0, 0));
        try std.testing.expectEqual(@as(u32, 't'), buffer.get(0, 0).?.char);
    }
}

test "Context palette and notification ABI validate input and mutation authority" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 16, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const core = context.?.core;
    const session = try core.createSession(.{});
    const id = handleToC(session);
    try core.attachSessionRenderer(session, 2, 1, .{ .remote_mode = .remote });
    const color = [_]u16{ 255, 0, 0, 255 };
    var output: u32 = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_notification(null, &id, "x", 1, null, 0, &output));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_notification(context, &id, null, 1, null, 0, &output));
    try std.testing.expectEqual(0, output);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_notification(context, &id, "x", 1, null, 1, &output));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_palette_state(context, &id, null, 1, &color, &color, 1));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_palette_state(context, &id, null, 257, &color, &color, 1));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_palette_state(context, &id, null, 0, &.{ 256, 0, 0, 255 }, &color, 1));
    try std.testing.expectEqual(c.OT_INVALID_PHASE, ot_session_set_palette_state(context, &id, null, 0, &color, &color, 1));
    try std.testing.expectEqual(c.OT_INVALID_PHASE, ot_session_notification(context, &id, "x", 1, null, 0, &output));
    core.mutating = true;
    defer core.mutating = false;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_session_set_palette_state(context, &id, null, 0, &color, &color, 1));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_session_notification(context, &id, "x", 1, null, 0, &output));
}

test "Context color matrix ABI checks spans handles and reentry" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 16, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const core = context.?.core;
    const target = handleToC(try core.createBuffer(2, 1, .{}));
    const matrix = [_]f32{ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 };
    var strength: f32 = 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_color_matrix(null, &target, null, &matrix, 16, null, 0, &strength, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_color_matrix(context, null, null, &matrix, 16, null, 0, &strength, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_color_matrix(context, &target, null, null, 16, null, 0, &strength, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_color_matrix(context, &target, null, &matrix, 15, null, 0, &strength, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_color_matrix(context, &target, null, &matrix, 16, null, 3, &strength, 0));
    var foreign = target;
    foreign.context_id += 1;
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_buffer_color_matrix(context, &foreign, null, &matrix, 16, null, 0, &strength, 0));
    var frame = std.mem.zeroes(c.ot_scene_frame_request);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_color_matrix(context, &target, &frame, &matrix, 16, null, 0, &strength, 0));
    try std.testing.expectEqual(c.OT_OK, ot_buffer_color_matrix(context, &target, null, &matrix, 16, null, 0, &strength, 3));
    core.mutating = true;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_buffer_color_matrix(context, &target, null, &matrix, 16, null, 0, &strength, 0));
    core.mutating = false;
    try core.destroy(handleFromC(target));
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_buffer_color_matrix(context, &target, null, &matrix, 16, null, 0, &strength, 0));
}

test "Context image ABI rejects invalid records identities and mutation reentry" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 16, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const core = context.?.core;
    const source = try @import("image.zig").createFromRgba(std.testing.allocator, &.{ 255, 0, 0, 255 }, 1, 1, 4);
    defer source.deinit();
    const image = handleToC(try core.importImage(source));
    const target = handleToC(try core.createBuffer(2, 1, .{}));
    const session = try core.createSession(.{});
    const session_c = handleToC(session);
    try core.attachSessionRenderer(session, 2, 1, .{ .remote_mode = .local });
    _ = try core.sceneCreateNode(session, c.OT_SCENE_ROOT, 1);
    var node = std.mem.zeroes(c.ot_handle);
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(context, &session_c, c.OT_SCENE_IMAGE, 2, &node));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_image(context, &node, &image, c.OT_IMAGE_COVER, c.OT_IMAGE_PROTOCOL_BLOCKS, &target));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_image(null, &node, &image, 0, 0, null));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_image(context, null, &image, 0, 0, null));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_image(context, &node, &image, 3, 0, null));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_image(context, &node, &image, 0, 4, null));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_image(context, &node, &target, 0, 0, null));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_image(context, &node, &image, 0, 0, &image));
    var foreign = image;
    foreign.context_id += 1;
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_scene_set_image(context, &node, &foreign, 0, 0, null));

    var draw = std.mem.zeroes(c.ot_image_draw_options);
    draw.struct_size = @sizeOf(c.ot_image_draw_options);
    draw.abi_version = c.OT_CONTEXT_ABI_VERSION;
    draw.width = 2;
    draw.height = 1;
    draw.protocol = c.OT_IMAGE_PROTOCOL_BLOCKS;
    var drawn: u32 = 99;
    for (0..9) |field| {
        var invalid = draw;
        switch (field) {
            0 => invalid.struct_size -= 1,
            1 => invalid.abi_version += 1,
            2 => invalid.flags = 4,
            3 => invalid.protocol = 4,
            4 => invalid.reserved[0] = 1,
            5 => invalid.reserved[1] = 1,
            6 => invalid.source_width = 1,
            7 => invalid.source_height = 1,
            8 => invalid.source_x = 2,
            else => unreachable,
        }
        const before = (try core.raw().getBuffer(handleFromC(target))).buffer.char[0];
        try std.testing.expectEqual(if (field == 1) c.OT_UNSUPPORTED_VERSION else c.OT_INVALID_ARGUMENT, ot_buffer_draw_image(context, &target, null, &image, &invalid, &drawn));
        try std.testing.expectEqual(99, drawn);
        try std.testing.expectEqual(before, (try core.raw().getBuffer(handleFromC(target))).buffer.char[0]);
    }
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw_image(null, &target, null, &image, &draw, &drawn));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw_image(context, null, null, &image, &draw, &drawn));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw_image(context, &target, null, null, &draw, &drawn));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw_image(context, &target, null, &image, null, &drawn));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw_image(context, &target, null, &image, &draw, null));
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_buffer_draw_image(context, &target, null, &foreign, &draw, &drawn));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_buffer_draw_image(context, &target, null, &target, &draw, &drawn));
    var frame = std.mem.zeroes(c.ot_scene_frame_request);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw_image(context, &target, &frame, &image, &draw, &drawn));
    try std.testing.expectEqual(99, drawn);
    try std.testing.expectEqual(c.OT_OK, ot_buffer_draw_image(context, &target, null, &image, &draw, &drawn));
    try std.testing.expectEqual(1, drawn);
    draw.x = 2;
    try std.testing.expectEqual(c.OT_OK, ot_buffer_draw_image(context, &target, null, &image, &draw, &drawn));
    try std.testing.expectEqual(0, drawn);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_image_resolution(null, &session_c, 2, 1, 16, 16));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_image_resolution(context, null, 2, 1, 16, 16));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_image_resolution(context, &session_c, 2, 0, 16, 16));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_session_set_image_resolution(context, &image, 2, 1, 16, 16));
    try std.testing.expectEqual(c.OT_OK, ot_session_set_image_resolution(context, &session_c, 2, 1, 16, 16));
    try std.testing.expectEqual(c.OT_OK, ot_session_set_image_resolution(context, &session_c, 0, 0, 0, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_kitty_image_transport(null, &session_c, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_kitty_image_transport(context, null, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_kitty_image_transport(context, &session_c, 3));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_session_set_kitty_image_transport(context, &image, 0));
    try std.testing.expectEqual(c.OT_OK, ot_session_set_kitty_image_transport(context, &session_c, 0));
    try std.testing.expectEqual(c.OT_OK, ot_session_set_kitty_image_transport(context, &session_c, 1));
    var kitty = std.mem.zeroes(c.ot_session_kitty_image_transport);
    kitty.struct_size = @sizeOf(c.ot_session_kitty_image_transport);
    kitty.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_get_kitty_image_transport(context, &session_c, null));
    try std.testing.expectEqual(c.OT_OK, ot_session_get_kitty_image_transport(context, &session_c, &kitty));
    try std.testing.expectEqual(@as(u32, 1), kitty.requested);
    var retry: u32 = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_poll_kitty_image_transport(context, &session_c, 0, null));
    try std.testing.expectEqual(c.OT_OK, ot_session_poll_kitty_image_transport(context, &session_c, 0, &retry));
    try std.testing.expectEqual(@as(u32, 0), retry);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_cancel_kitty_image_transport(context, &session_c, 2));
    try std.testing.expectEqual(c.OT_OK, ot_session_cancel_kitty_image_transport(context, &session_c, 0));
    var reply_result: u32 = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_process_kitty_image_reply(context, &session_c, null, 1, &reply_result));
    try std.testing.expectEqual(c.OT_OK, ot_session_process_kitty_image_reply(context, &session_c, null, 0, &reply_result));
    try std.testing.expectEqual(@as(u32, 0), reply_result);
    try std.testing.expectEqual(c.OT_OK, ot_session_start_kitty_file_probe(context, &session_c));
    {
        core.mutating = true;
        defer core.mutating = false;
        core.scene_measuring = true;
        defer core.scene_measuring = false;
        var measured: u32 = 99;
        try std.testing.expectEqual(c.OT_OK, ot_scene_has_measure(context, &node, &measured));
        try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_scene_set_image(context, &node, null, 0, 0, null));
        try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_buffer_draw_image(context, &target, null, &image, &draw, &drawn));
        try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_session_set_image_resolution(context, &session_c, 0, 0, 0, 0));
        try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_session_set_kitty_image_transport(context, &session_c, 0));
        try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_session_start_kitty_file_probe(context, &session_c));
    }
    try std.testing.expectEqual(c.OT_OK, ot_image_destroy(context, &image));
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_buffer_draw_image(context, &target, null, &image, &draw, &drawn));
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_scene_set_image(context, &node, &image, 0, 0, null));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_image(context, &node, null, 0, 0, null));
}

test "Context focused draw records validate exact size before payload access" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const core = context.?.core;
    const buffer = handleToC(try core.createBuffer(2, 1, .{}));
    const clear: c.ot_buffer_draw_clear = .{
        .header = .{
            .struct_size = @sizeOf(c.ot_buffer_draw_clear),
            .abi_version = c.OT_CONTEXT_ABI_VERSION,
            .operation = c.OT_BUFFER_DRAW_CLEAR,
            .flags = 0,
        },
        .background = .{ 255, 0, 0, 255 },
    };
    try std.testing.expectEqual(c.OT_OK, ot_buffer_draw(context, &buffer, null, &clear.header, null, null, 0, null, 0));
    const target = try core.raw().getBuffer(handleFromC(buffer));
    try std.testing.expectEqual([4]u16{ 255, 0, 0, 255 }, target.buffer.bg[0]);
    inline for (.{
        .{ c.ot_buffer_draw_clear, c.OT_BUFFER_DRAW_CLEAR },
        .{ c.ot_buffer_draw_fill, c.OT_BUFFER_DRAW_FILL },
        .{ c.ot_buffer_draw_text_record, c.OT_BUFFER_DRAW_TEXT },
        .{ c.ot_buffer_draw_cell, c.OT_BUFFER_DRAW_CELL },
        .{ c.ot_buffer_draw_cell, c.OT_BUFFER_DRAW_CELL_BLEND },
        .{ c.ot_buffer_draw_cell, c.OT_BUFFER_DRAW_CHAR },
        .{ c.ot_buffer_draw_box, c.OT_BUFFER_DRAW_BOX },
        .{ c.ot_buffer_draw_compose, c.OT_BUFFER_DRAW_COMPOSE },
        .{ c.ot_buffer_draw_alpha, c.OT_BUFFER_DRAW_RESPECT_ALPHA },
    }) |entry| {
        var header: c.ot_buffer_draw_header = .{
            .struct_size = @sizeOf(entry[0]),
            .abi_version = c.OT_CONTEXT_ABI_VERSION,
            .operation = entry[1],
            .flags = 0,
        };
        for ([_]u32{ 0, @sizeOf(entry[0]) - 1, @sizeOf(entry[0]) + 4, 136 }) |size| {
            header.struct_size = size;
            try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw(context, &buffer, null, &header, null, null, 0, null, 0));
        }
        header.struct_size = @sizeOf(entry[0]);
        header.flags = 8;
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw(context, &buffer, null, &header, null, null, 0, null, 0));
        header.flags = 0;
        header.abi_version += 1;
        try std.testing.expectEqual(c.OT_UNSUPPORTED_VERSION, ot_buffer_draw(context, &buffer, null, &header, null, null, 0, null, 0));
        try std.testing.expectEqual([4]u16{ 255, 0, 0, 255 }, target.buffer.bg[0]);
    }
}

test "Context buffer ABI rejects invalid arguments without writing outputs" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 8, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const core = context.?.core;
    const kept: c.ot_handle = .{ .context_id = 77, .slot = 77, .generation = 77 };

    const valid: c.ot_buffer_options = .{
        .struct_size = @sizeOf(c.ot_buffer_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .width = 2,
        .height = 1,
        .width_method = c.OT_WIDTH_METHOD_UNICODE,
        .flags = c.OT_BUFFER_RESPECT_ALPHA,
    };
    var options: [6]c.ot_buffer_options = @splat(valid);
    options[0].struct_size += 1;
    options[1].abi_version += 1;
    options[2].flags = 2;
    options[3].width_method = c.OT_WIDTH_METHOD_UNICODE_WIDE + 1;
    options[4].width = 0;
    options[5].height = 9;
    for (options, 0..) |invalid, index| {
        var out = kept;
        const expected = if (index == 1) c.OT_UNSUPPORTED_VERSION else c.OT_INVALID_ARGUMENT;
        try std.testing.expectEqual(expected, ot_buffer_create(context, &invalid, &out));
        try std.testing.expectEqual(kept, out);
    }
    var out = kept;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_create(null, &valid, &out));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_create(context, null, &out));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_create(context, &valid, null));
    try std.testing.expectEqual(kept, out);
    var unicode = kept;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, unicode_transport.ot_unicode_create(context, "a", 1, c.OT_WIDTH_METHOD_UNICODE_WIDE + 1, &unicode));
    try std.testing.expectEqual(kept, unicode);
    // Unknown flags, and following a session with a method no session uses, are rejected.
    for ([_][2]u32{ .{ c.OT_WIDTH_METHOD_UNICODE, 2 }, .{ c.OT_WIDTH_METHOD_NO_ZWJ, 1 }, .{ c.OT_WIDTH_METHOD_UNICODE, 0 }, .{ c.OT_WIDTH_METHOD_WCWIDTH, 1 } }) |row| {
        const edit_options: c.ot_edit_buffer_options = .{ .struct_size = @sizeOf(c.ot_edit_buffer_options), .abi_version = c.OT_CONTEXT_ABI_VERSION, .width_method = row[0], .flags = row[1] };
        const valid_flags = row[1] < 2 and row[0] != c.OT_WIDTH_METHOD_NO_ZWJ;
        try std.testing.expectEqual(if (valid_flags) c.OT_OK else c.OT_INVALID_ARGUMENT, ot_edit_buffer_create(context, &edit_options, &out));
        if (valid_flags) try std.testing.expectEqual(row[1] == 1, (try core.raw().getEditBuffer(handleFromC(out))).follow_width);
        if (valid_flags) try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_destroy(context, &out));
    }
    for (std.enums.values(WidthMethod)) |method| {
        var width_options = valid;
        width_options.width_method = @backingInt(method);
        try std.testing.expectEqual(c.OT_OK, ot_buffer_create(context, &width_options, &out));
        const value = try core.raw().getBuffer(handleFromC(out));
        try std.testing.expectEqual(method, value.width_method);
        try std.testing.expect(value.respectAlpha);
        try std.testing.expectEqual(c.OT_OK, ot_buffer_destroy(context, &out));
    }

    const target = handleToC(try core.createBuffer(2, 1, .{}));
    const bytes: [48]u8 = @splat(0);
    const samples = [_]f32{0};
    const color = [_]u16{ 255, 255, 255, 255 };
    var opacity: f32 = 1;
    var result: f32 = 77;
    var lease = std.mem.zeroes(c.ot_buffer_lease_snapshot);
    lease.struct_size = @sizeOf(c.ot_buffer_lease_snapshot);
    lease.abi_version = c.OT_CONTEXT_ABI_VERSION;
    const statuses = [_]c.ot_status{
        ot_buffer_destroy(context, null),
        ot_buffer_resize(context, null, 2, 1),
        ot_buffer_resize(context, &target, 0, 1),
        ot_buffer_resize(context, &target, 3, 3),
        ot_buffer_stack(context, null, null, c.OT_BUFFER_STACK_GET_OPACITY, 0, 0, 0, 0, &opacity, &result),
        ot_buffer_stack(context, &target, null, c.OT_BUFFER_STACK_GET_OPACITY, 0, 0, 0, 0, null, &result),
        ot_buffer_stack(context, &target, null, c.OT_BUFFER_STACK_GET_OPACITY, 0, 0, 0, 0, &opacity, null),
        ot_buffer_stack(context, &target, null, c.OT_BUFFER_STACK_CLEAR_OPACITY + 1, 0, 0, 0, 0, &opacity, &result),
        ot_buffer_draw_grid(context, null, null, null, null, 0, null, 0),
        ot_buffer_draw_packed(context, null, null, &bytes, bytes.len, 0, 0, 1, 1),
        ot_buffer_draw_packed(context, &target, null, null, 1, 0, 0, 1, 1),
        ot_buffer_draw_supersample(context, null, null, &bytes, 16, 0, 0, 1, 16),
        ot_buffer_draw_supersample(context, &target, null, null, 1, 0, 0, 1, 16),
        ot_buffer_draw_supersample(context, &target, null, &bytes, 16, 0, 0, 2, 16),
        ot_buffer_draw_grayscale(context, null, null, &samples, 1, 0, 0, 1, 1, null, null, 0),
        ot_buffer_draw_grayscale(context, &target, null, null, 1, 0, 0, 1, 1, null, null, 0),
        ot_buffer_draw_grayscale(context, &target, null, &samples, 1, 0, 0, 1, 1, null, null, 2),
        ot_buffer_acquire_lease(context, null, &lease),
        ot_buffer_acquire_lease(context, &target, null),
        unicode_transport.ot_buffer_draw_unicode(context, null, null, &kept, 0, 0, 0, &color, &color, 0),
        unicode_transport.ot_buffer_draw_unicode(context, &target, null, null, 0, 0, 0, &color, &color, 0),
        unicode_transport.ot_buffer_draw_unicode(context, &target, null, &kept, 0, 0, 0, null, &color, 0),
        unicode_transport.ot_buffer_draw_unicode(context, &target, null, &kept, 0, 0, 0, &color, null, 0),
    };
    for (statuses, 0..) |status, index| {
        errdefer std.debug.print("row {d}\n", .{index});
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, status);
    }
    try std.testing.expectEqual(@as(f32, 77), result);
    for ([_]struct { u32, u32, u32, c.ot_status }{
        .{ @sizeOf(c.ot_buffer_lease_snapshot) + 1, c.OT_CONTEXT_ABI_VERSION, 0, c.OT_INVALID_ARGUMENT },
        .{ @sizeOf(c.ot_buffer_lease_snapshot), c.OT_CONTEXT_ABI_VERSION + 1, 0, c.OT_UNSUPPORTED_VERSION },
        .{ @sizeOf(c.ot_buffer_lease_snapshot), c.OT_CONTEXT_ABI_VERSION, 1, c.OT_INVALID_ARGUMENT },
    }) |row| {
        var snapshot = std.mem.zeroes(c.ot_buffer_lease_snapshot);
        snapshot.struct_size = row[0];
        snapshot.abi_version = row[1];
        snapshot.reserved = row[2];
        try std.testing.expectEqual(row[3], ot_buffer_acquire_lease(context, &target, &snapshot));
        try std.testing.expectEqual(@as(u64, 0), snapshot.char_ptr);
    }
    const value = try core.raw().getBuffer(handleFromC(target));
    try std.testing.expectEqual(@as(u32, 2), value.width);
    try std.testing.expectEqual(@as(usize, 0), value.scissor_stack.items.len);
    try std.testing.expectEqual(@as(u32, 0), core.lease_count);
}

test "Context console ABI validates rectangle frame and diagnostic arguments" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const core = handle.?.core;
    const session = handleToC(try core.createSession(.{}));
    try core.attachSessionRenderer(handleFromC(session), 4, 1, .{ .remote_mode = .remote });
    _ = try core.sceneCreateNode(handleFromC(session), 0, 1);
    const buffer = handleToC(try core.createBuffer(2, 1, .{}));
    const red: [4]u16 = .{ 255, 0, 0, 255 };
    var fill = std.mem.zeroes(c.ot_buffer_draw_fill);
    fill.header.struct_size = @sizeOf(c.ot_buffer_draw_fill);
    fill.header.abi_version = c.OT_CONTEXT_ABI_VERSION;
    fill.header.operation = c.OT_BUFFER_DRAW_FILL;
    fill.width = std.math.maxInt(u32);
    fill.height = 1;
    fill.background = red;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw(handle, null, null, &fill.header, null, null, 0, null, 0));
    try std.testing.expectEqual(c.OT_OK, ot_buffer_draw(handle, &buffer, null, &fill.header, null, null, 0, null, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_debug_overlay(handle, &session, 2, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_set_debug_overlay(handle, &session, 1, 4));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_update_stats(handle, &session, std.math.nan(f64), 60, 0));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_session_update_memory_stats(handle, &buffer, 1, 2, 3));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_dump_hit_grid(handle, null));
    try std.testing.expectEqual(c.OT_OK, ot_session_set_debug_overlay(handle, &session, 1, 3));
    try std.testing.expectEqual(c.OT_OK, ot_session_update_stats(handle, &session, 1.5, 60, 0.25));
    try std.testing.expectEqual(c.OT_OK, ot_session_update_memory_stats(handle, &session, 1, 2, 3));
    const config: c.ot_scene_frame_options = .{
        .struct_size = @sizeOf(c.ot_scene_frame_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .background = .{ 0, 0, 0, 255 },
        .use_mouse = 0,
        .excluded_hit_num = 0,
        .max_layout_rounds = 8,
        .max_host_requests = 64,
        .preserve_unwritten = 0,
    };
    var frame = std.mem.zeroes(c.ot_scene_frame_request);
    frame.struct_size = @sizeOf(c.ot_scene_frame_request);
    frame.abi_version = c.OT_CONTEXT_ABI_VERSION;
    var geometry = std.mem.zeroes(c.ot_scene_frame_geometry);
    geometry.struct_size = @sizeOf(c.ot_scene_frame_geometry);
    geometry.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(handle, &session, null, &config, null, 0, &frame, &geometry));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_draw_buffer(handle, &session, null, &buffer, 0, 0));
    frame.reserved[0] = 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_draw_buffer(handle, &session, &frame, &buffer, 0, 0));
    frame.reserved[0] = 0;
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_draw_buffer(handle, &session, &frame, &buffer, 1, 0));
    try std.testing.expectEqual(red, (try core.raw().getSessionRenderer(handleFromC(session))).getNextBuffer().buffer.bg[1]);
    var text_draw = std.mem.zeroes(c.ot_buffer_draw_text_record);
    text_draw.header.struct_size = @sizeOf(c.ot_buffer_draw_text_record);
    text_draw.header.abi_version = c.OT_CONTEXT_ABI_VERSION;
    text_draw.header.operation = c.OT_BUFFER_DRAW_TEXT;
    text_draw.foreground = red;
    const draw = &text_draw.header;
    try std.testing.expectEqual(c.OT_OK, ot_buffer_draw(handle, &buffer, null, draw, null, "AB", 2, null, 0));
    try std.testing.expectEqual(c.OT_OK, ot_buffer_draw(handle, &session, &frame, draw, null, "CD", 2, null, 0));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_buffer_draw(handle, &session, null, draw, null, "AB", 2, null, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw(handle, &buffer, null, draw, null, null, 1, null, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw(handle, &buffer, null, draw, null, "\xff", 1, null, 0));
    draw.flags = 2;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_draw(handle, &buffer, null, draw, null, null, 0, null, 0));
    draw.flags = 0;
    try std.testing.expectEqualSlices(u32, &.{ 'C', 'D' }, (try core.raw().getSessionRenderer(handleFromC(session))).getNextBuffer().buffer.char[0..2]);
    core.mutating = true;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_buffer_draw(handle, &buffer, null, draw, null, null, 0, null, 0));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_session_dump_hit_grid(handle, &session));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_buffer_draw(handle, &buffer, null, &fill.header, null, null, 0, null, 0));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_scene_frame_draw_buffer(handle, &session, &frame, &buffer, 0, 0));
    core.mutating = false;
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_cancel(handle, &session, frame.frame_id));
    try std.testing.expectEqual(c.OT_STALE_FRAME, ot_scene_frame_draw_buffer(handle, &session, &frame, &buffer, 0, 0));
    try std.testing.expectEqual(c.OT_STALE_FRAME, ot_buffer_draw(handle, &session, &frame, draw, null, null, 0, null, 0));
}

test "Context editor transport commands preserve provider unset and reject reentry" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 16, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const core = handle.?.core;
    const session = try core.createSession(.{});
    try core.attachSessionRenderer(session, 8, 2, .{ .remote_mode = .remote });
    _ = try core.sceneCreateNode(session, c.OT_SCENE_ROOT, 1);
    const node = try core.sceneCreateNode(session, c.OT_SCENE_EDITOR, 2);
    const edit = handleToC(try core.createEditBuffer(.unicode));
    const view = try core.createEditorView(handleFromC(edit), 8, 2);
    try core.sceneSetEditorView(node, view);
    try core.sceneSetMeasure(node, null);
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_set_text(handle, &edit, "ab", 2, 0));
    try std.testing.expectEqual(c.OT_OK, editor_transport.ot_edit_buffer_command(handle, &edit, c.OT_EDIT_MOVE_RIGHT, 0));
    try std.testing.expectEqual(1, (try core.raw().getEditBuffer(handleFromC(edit))).buffer.getPrimaryCursor().col);
    try std.testing.expect(!try core.sceneHasMeasure(node));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, editor_transport.ot_edit_buffer_command(handle, &edit, c.OT_EDIT_MOVE_RIGHT, c.OT_EDIT_ATOMIC + 1));
    core.mutating = true;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, editor_transport.ot_edit_buffer_command(handle, &edit, c.OT_EDIT_DELETE_FORWARD, 0));
    core.mutating = false;
    try std.testing.expectEqual(c.OT_OK, editor_transport.ot_edit_buffer_command(handle, &edit, c.OT_EDIT_DELETE_FORWARD, 0));
    var bytes: [8]u8 = undefined;
    var count: u32 = 0;
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_get_text(handle, &edit, &bytes, bytes.len, &count));
    try std.testing.expectEqualStrings("a", bytes[0..count]);
    const view_handle = handleToC(view);
    const viewport: c.ot_editor_viewport = .{ .struct_size = @sizeOf(c.ot_editor_viewport), .abi_version = c.OT_CONTEXT_ABI_VERSION, .x = 0, .y = 1, .width = 2, .height = 1 };
    try std.testing.expectEqual(c.OT_OK, editor_transport.ot_editor_view_set_viewport(handle, &view_handle, &viewport, 0, 0));
    var actual = viewport;
    try std.testing.expectEqual(c.OT_OK, editor_transport.ot_editor_view_get_viewport(handle, &view_handle, &actual));
    try std.testing.expectEqualDeep(viewport, actual);
    try std.testing.expectEqual(c.OT_OK, editor_transport.ot_editor_view_set_viewport(handle, &view_handle, &viewport, 0, 1));
    try std.testing.expect(!try core.sceneHasMeasure(node));
}

test "Context editor transport copies styles selections positions history and line queries" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 16, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const core = handle.?.core;
    const edit = handleToC(try core.createEditBuffer(.unicode));
    const view = handleToC(try core.createEditorView(handleFromC(edit), 2, 2));
    const style = handleToC(try core.createSyntaxStyle());
    const api = editor_transport;
    var definition: c.ot_editor_style = .{ .struct_size = @sizeOf(c.ot_editor_style), .abi_version = c.OT_CONTEXT_ABI_VERSION, .flags = c.OT_EDITOR_STYLE_FOREGROUND, .attributes = 0, .foreground = .{ 12, 34, 56, 255 }, .background = .{ 0, 0, 0, 0 } };
    var style_id: u32 = 99;
    try std.testing.expectEqual(c.OT_OK, api.ot_syntax_style_register(handle, &style, "test", 4, &definition, &style_id));
    try std.testing.expectEqual(1, style_id);
    var count: u32 = 99;
    try std.testing.expectEqual(c.OT_OK, api.ot_syntax_style_resolve(handle, &style, "test", 4, &count));
    try std.testing.expectEqual(style_id, count);
    try std.testing.expectEqual(c.OT_OK, api.ot_syntax_style_get_count(handle, &style, &count));
    try std.testing.expectEqual(1, count);
    try std.testing.expectEqual(c.OT_OK, api.ot_syntax_style_register(handle, &style, null, 0, &definition, &count));
    try std.testing.expectEqual(2, count);
    try std.testing.expectEqual(c.OT_OK, api.ot_syntax_style_resolve(handle, &style, null, 0, &count));
    try std.testing.expectEqual(2, count);
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_set_syntax_style(handle, &edit, &style));
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_set_defaults(handle, &edit, 1, &definition));
    definition.foreground[0] = 256;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, api.ot_edit_buffer_set_defaults(handle, &edit, 1, &definition));
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_set_text(handle, &edit, "abcd\nxy", 7, 0));
    try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_command(handle, &view, c.OT_EDITOR_WRAP_MODE, c.OT_SCENE_WRAP_CHAR));
    var info = std.mem.zeroes(c.ot_editor_view_info);
    info.struct_size = @sizeOf(c.ot_editor_view_info);
    info.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_get_info(handle, &view, 0, &info));
    try std.testing.expectEqual(2, info.virtual_line_count);
    try std.testing.expectEqual(3, info.total_virtual_line_count);
    var measure = std.mem.zeroes(c.ot_editor_measure);
    measure.struct_size = @sizeOf(c.ot_editor_measure);
    measure.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_measure(handle, &view, 4, 1, &measure));
    try std.testing.expectEqual(2, measure.line_count);
    var lines: [3]c.ot_scene_text_line = undefined;
    // logical=0 copies the two visible rows and the widest of them; logical=1 every row and the widest unwrapped line.
    for ([_]u32{ 0, 1 }, [_]u32{ 2, 3 }, [_]u32{ 2, 4 }) |logical, rows, widest| {
        try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_get_lines(handle, &view, logical, &lines, 3, &measure));
        try std.testing.expectEqual(rows, measure.line_count);
        try std.testing.expectEqual(widest, measure.width_cols_max);
        try std.testing.expectEqual(1, lines[1].wrap_index);
    }
    try std.testing.expectEqual(1, lines[2].source_line);
    const saved = measure;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, api.ot_editor_view_get_lines(handle, &view, 1, &lines, 1, &measure));
    try std.testing.expectEqualDeep(saved, measure);
    var position = std.mem.zeroes(c.ot_edit_position);
    position.struct_size = @sizeOf(c.ot_edit_position);
    position.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_get_position(handle, &edit, c.OT_EDIT_POSITION_OFFSET, 6, 0, &position));
    try std.testing.expectEqual(1, position.valid);
    try std.testing.expectEqual(1, position.row);
    try std.testing.expectEqual(1, position.col);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_get_position(handle, &edit, c.OT_EDIT_POSITION_OFFSET, 99, 0, &position));
    try std.testing.expectEqual(0, position.valid);
    var selection = std.mem.zeroes(c.ot_editor_selection);
    selection.struct_size = @sizeOf(c.ot_editor_selection);
    selection.abi_version = c.OT_CONTEXT_ABI_VERSION;
    selection.operation = c.OT_EDITOR_SELECT_SET;
    selection.start = 0;
    selection.end = 2;
    try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_select(handle, &view, &selection, &count));
    var bytes: [64]u8 = undefined;
    try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_get_selected_text(handle, &view, &bytes, bytes.len, &count));
    try std.testing.expectEqualStrings("ab", bytes[0..count]);
    var steps: u32 = 0;
    try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_replace_selection(handle, &view, "Q", 1, &steps));
    try std.testing.expectEqual(@as(u32, 3), steps);
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_get_text(handle, &edit, &bytes, bytes.len, &count));
    try std.testing.expectEqualStrings("Qcd\nxy", bytes[0..count]);
    count = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, api.ot_edit_buffer_history(handle, &edit, 0, &bytes, 63, &count));
    try std.testing.expectEqual(99, count);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_history(handle, &edit, 0, &bytes, bytes.len, &count));
    try std.testing.expect(count > 0);
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_get_text(handle, &edit, &bytes, bytes.len, &count));
    try std.testing.expectEqualStrings("cd\nxy", bytes[0..count]);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_history(handle, &edit, 0, &bytes, bytes.len, &count));
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_get_text(handle, &edit, &bytes, bytes.len, &count));
    try std.testing.expectEqualStrings("abcd\nxy", bytes[0..count]);
    const highlight: c.ot_edit_highlight = .{ .start = 0, .end = 2, .style_id = style_id, .priority = 1, .ref = 7 };
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_highlight(handle, &edit, c.OT_EDIT_HIGHLIGHT_ADD_LINE, 0, &highlight));
    var highlights: [1]c.ot_edit_highlight = undefined;
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_get_highlights(handle, &edit, 0, &highlights, 1, &count));
    try std.testing.expectEqual(1, count);
    try std.testing.expectEqualDeep(highlight, highlights[0]);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_highlight(handle, &edit, c.OT_EDIT_HIGHLIGHT_REMOVE_REF, 7, null));
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_get_range(handle, &edit, 1, 0, 1, 1, 1, &bytes, bytes.len, &count));
    try std.testing.expectEqualStrings("bcd\nx", bytes[0..count]);
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_set_text(handle, &edit, "a\xe7\x95\x8c\t\nz", 7, 0));
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_get_range(handle, &edit, 1, 0, 1, 0, 3, &bytes, bytes.len, &count));
    try std.testing.expectEqualStrings("\xe7\x95\x8c", bytes[0..count]);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_get_position(handle, &edit, c.OT_EDIT_POSITION_OFFSET, 3, 0, &position));
    try std.testing.expectEqual(3, position.col);
    // a, the wide character, the tab, the line break, and z take 1 + 2 + 2 + 1 + 1 cells.
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_measure_text(handle, &edit, "a\xe7\x95\x8c\t\nz", 7, &count));
    try std.testing.expectEqual(7, count);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_get_position(handle, &edit, c.OT_EDIT_POSITION_COORDS, 1, 1, &position));
    try std.testing.expectEqual(count, position.offset);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_buffer_measure_text(handle, &edit, null, 0, &count));
    try std.testing.expectEqual(0, count);
    // Without a buffer, the same settings give the same offset. Tab width 0 rounds to the default.
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_measure_text(handle, "a\xe7\x95\x8c\t\nz", 7, c.OT_WIDTH_METHOD_UNICODE, 0, &count));
    try std.testing.expectEqual(7, count);
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_measure_text(handle, null, 0, c.OT_WIDTH_METHOD_UNICODE, 0, &count));
    try std.testing.expectEqual(0, count);
    try std.testing.expectEqual(c.OT_WRONG_KIND, api.ot_edit_buffer_measure_text(handle, &view, "a", 1, &count));
    core.mutating = true;
    core.scene_measuring = true;
    try std.testing.expectEqual(c.OT_OK, api.ot_editor_view_get_info(handle, &view, 0, &info));
    try std.testing.expectEqual(c.OT_OK, api.ot_edit_measure_text(handle, "a", 1, c.OT_WIDTH_METHOD_UNICODE, 0, &count));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, api.ot_editor_view_select(handle, &view, &selection, &count));
    core.scene_measuring = false;
    core.mutating = false;
    try std.testing.expectEqual(c.OT_OK, ot_editor_view_destroy(handle, &view));
    try std.testing.expectEqual(c.OT_STALE_HANDLE, api.ot_editor_view_get_info(handle, &view, 0, &info));
}

test "Context editor ABI validates bindings records and readonly admission" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 16, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const core = handle.?.core;
    const session = try core.createSession(.{});
    try core.attachSessionRenderer(session, 8, 2, .{ .remote_mode = .remote });
    _ = try core.sceneCreateNode(session, c.OT_SCENE_ROOT, 1);
    const node = handleToC(try core.sceneCreateNode(session, c.OT_SCENE_EDITOR, 2));
    const peer = handleToC(try core.sceneCreateNode(session, c.OT_SCENE_EDITOR, 3));
    const edit = handleToC(try core.createEditBuffer(.unicode));
    var view = std.mem.zeroes(c.ot_handle);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_editor_view_create(handle, &edit, std.math.maxInt(u32), 2, &view));
    try std.testing.expectEqual(0, view.context_id);
    try std.testing.expectEqual(c.OT_OK, ot_editor_view_create(handle, &edit, 8, 2, &view));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_editor_view(handle, &node, &view));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_scene_set_editor_view(handle, &peer, &view));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_editor_view(handle, &node, &edit));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_editor_view(handle, null, &view));
    var foreign = view;
    foreign.context_id += 1;
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_scene_set_editor_view(handle, &node, &foreign));

    var paint: c.ot_scene_editor_options = .{
        .struct_size = @sizeOf(c.ot_scene_editor_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .show_cursor = 1,
        .style = 2,
        .blinking = 0,
        .reserved = 0,
        .color = .{ 128, 0, 255, 255 },
        .mouse_pointer = c.OT_MOUSE_POINTER_UNCHANGED,
        .reserved2 = 0,
    };
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_editor_options(handle, &node, &paint));
    const accepted = (try core.raw().getRenderable(handleFromC(node))).scene_node.?.control.editor;
    for (0..8) |field| {
        var invalid = paint;
        switch (field) {
            0 => invalid.struct_size -= 1,
            1 => invalid.abi_version += 1,
            2 => invalid.reserved = 1,
            3 => invalid.show_cursor = 2,
            4 => invalid.blinking = 2,
            5 => invalid.style = 4,
            6 => invalid.color[0] = 256,
            7 => invalid.mouse_pointer = c.OT_MOUSE_POINTER_MAX + 1,
            else => unreachable,
        }
        try std.testing.expectEqual(if (field == 1) c.OT_UNSUPPORTED_VERSION else c.OT_INVALID_ARGUMENT, ot_scene_set_editor_options(handle, &node, &invalid));
        try std.testing.expectEqualDeep(accepted, (try core.raw().getRenderable(handleFromC(node))).scene_node.?.control.editor);
    }
    var info = std.mem.zeroes(c.ot_edit_buffer_info);
    info.struct_size = 0;
    info.abi_version = c.OT_CONTEXT_ABI_VERSION;
    const before = info;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_edit_buffer_get_info(handle, &edit, &info));
    try std.testing.expectEqualDeep(before, info);
    info.struct_size = @sizeOf(c.ot_edit_buffer_info);
    core.mutating = true;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_edit_buffer_get_info(handle, &edit, &info));
    core.scene_measuring = true;
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_get_info(handle, &edit, &info));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_edit_buffer_set_cursor(handle, &edit, 0, 0));
    core.scene_measuring = false;
    core.mutating = false;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_editor_view(handle, &node, null));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_editor_view(handle, &peer, &view));
    try std.testing.expectEqual(c.OT_OK, ot_editor_view_destroy(handle, &view));
    try std.testing.expect((try core.raw().getRenderable(handleFromC(peer))).scene_node.?.editor == null);
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_scene_set_editor_view(handle, &node, &view));
    try std.testing.expectEqual(c.OT_OK, ot_edit_buffer_destroy(handle, &edit));
}

fn cursorUpdate(fields: u32, values: anytype) c.ot_session_cursor_update {
    var update = std.mem.zeroes(c.ot_session_cursor_update);
    update.fields = fields;
    inline for (@typeInfo(@TypeOf(values)).@"struct".field_names) |name| @field(update, name) = @field(values, name);
    return update;
}

/// A well-formed idle root report unless values override its fields.
inline fn programStatus(comptime values: anytype, comptime text: []const u8) []const u8 {
    comptime {
        var report = std.mem.zeroes(c.ot_session_program_status);
        report.state = c.OT_PROGRAM_STATE_IDLE;
        for (@typeInfo(@TypeOf(values)).@"struct".field_names) |name| @field(report, name) = @field(values, name);
        const bytes = std.mem.toBytes(report) ++ text[0..text.len].*;
        return &bytes;
    }
}

/// A well-formed report with token "t" and argc one-byte elements (one unless values override the fields).
inline fn programResume(comptime values: anytype, comptime text: []const u8) []const u8 {
    comptime {
        var report = std.mem.zeroes(c.ot_session_program_resume);
        report.pid = 1;
        report.time = 1;
        report.token_len = 1;
        report.argc = 1;
        for (@typeInfo(@TypeOf(values)).@"struct".field_names) |name| @field(report, name) = @field(values, name);
        const bytes = std.mem.toBytes(report) ++ std.mem.toBytes(@as([report.argc]u32, @splat(std.mem.nativeToLittle(u32, 1)))) ++ text[0..text.len].*;
        return &bytes;
    }
}

test "Context ABI Session control decodes kinds arguments and cursor records before admission" {
    const context = try createTestContext(.{ .object_capacity = 1, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const session = try context.core.createSession(.{});
    try context.core.attachSessionRenderer(session, 8, 2, .{ .remote_mode = .remote });
    const id = handleToC(session);
    const terminal = &(try context.core.raw().getSession(session)).renderer.?.terminal;
    const Cursor = c.ot_session_cursor_update;
    const Case = struct {
        kind: u32 = c.OT_CONTROL_CURSOR,
        argument: u32 = 0,
        bytes: []const u8 = "",
        cursor: ?Cursor = null,
        cursor_size: u32 = @sizeOf(Cursor),
        null_bytes: bool = false,
        struct_size: u32 = @sizeOf(c.ot_session_control_options),
        abi_version: u32 = c.OT_CONTEXT_ABI_VERSION,
        reserved: u32 = 0,
        // Well-formed terminal controls reach admission, which rejects the uninitialized terminal.
        status: c.ot_status = c.OT_INVALID_ARGUMENT,
    };
    const cases = [_]Case{
        .{ .kind = c.OT_CONTROL_TITLE, .bytes = "t", .struct_size = @sizeOf(c.ot_session_control_options) + 1 },
        .{ .kind = c.OT_CONTROL_TITLE, .bytes = "t", .abi_version = c.OT_CONTEXT_ABI_VERSION + 1, .status = c.OT_UNSUPPORTED_VERSION },
        .{ .kind = c.OT_CONTROL_TITLE, .bytes = "t", .reserved = 1 },
        .{ .kind = c.OT_CONTROL_TITLE, .null_bytes = true },
        .{ .kind = 0 },
        .{ .kind = c.OT_CONTROL_PROGRAM_RESUME + 1 },
        // The sentinel end, like the cursor, applies in any open phase and takes no argument.
        .{ .kind = c.OT_CONTROL_END_REPLY_SENTINEL, .argument = 1 },
        .{ .kind = c.OT_CONTROL_END_REPLY_SENTINEL, .bytes = "x" },
        .{ .kind = c.OT_CONTROL_END_REPLY_SENTINEL, .status = c.OT_OK },
        .{ .kind = c.OT_CONTROL_RESTORE_MODES, .bytes = "x" },
        // Program status records have known enums and fields, zero unselected progress, and exact text lengths.
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{}, "")[1..] },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .state = 0 }, "") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .state = c.OT_PROGRAM_STATE_CLEAR + 1 }, "") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .kind = c.OT_PROGRAM_KIND_AUTH + 1 }, "") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .fields = 2 }, "") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .progress = 1 }, "") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .fields = c.OT_PROGRAM_STATUS_PROGRESS, .progress = 256 }, "") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .message_len = 2 }, "m") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .id_len = 1 }, "id") },
        .{ .kind = c.OT_CONTROL_PROGRAM_STATUS, .bytes = programStatus(.{ .id_len = std.math.maxInt(u32), .app_len = 2 }, "a") },
        // Program resume records have known flags, zero reserved, and lengths that sum to the payload.
        .{ .kind = c.OT_CONTROL_PROGRAM_RESUME, .bytes = programResume(.{ .flags = 2 }, "tx") },
        .{ .kind = c.OT_CONTROL_PROGRAM_RESUME, .bytes = programResume(.{ .reserved = 1 }, "tx") },
        .{ .kind = c.OT_CONTROL_PROGRAM_RESUME, .bytes = programResume(.{}, "txx") },
        .{ .kind = c.OT_CONTROL_PROGRAM_RESUME, .bytes = programResume(.{ .argc = 65 }, "t" ++ @as([65]u8, @splat('x'))) },
        // Cursor records have an exact size, known fields, bounded values, and zero unselected values.
        .{ .cursor = cursorUpdate(0, .{}), .argument = 1 },
        .{ .cursor = cursorUpdate(0, .{}), .cursor_size = @sizeOf(Cursor) - 1 },
        .{ .cursor = cursorUpdate(32, .{}) },
        .{ .cursor = cursorUpdate(c.OT_CURSOR_POSITION, .{ .visible = 2 }) },
        .{ .cursor = cursorUpdate(c.OT_CURSOR_STYLE, .{ .style = 4 }) },
        .{ .cursor = cursorUpdate(c.OT_CURSOR_BLINKING, .{ .blinking = 2 }) },
        .{ .cursor = cursorUpdate(c.OT_CURSOR_MOUSE_POINTER, .{ .mouse_pointer = c.OT_MOUSE_POINTER_MAX + 1 }) },
        .{ .cursor = cursorUpdate(0, .{ .y = 1 }) },
        .{ .cursor = cursorUpdate(0, .{ .visible = 1 }) },
        .{ .cursor = cursorUpdate(0, .{ .style = 1 }) },
        .{ .cursor = cursorUpdate(0, .{ .blinking = 1 }) },
        .{ .cursor = cursorUpdate(0, .{ .mouse_pointer = 1 }) },
        .{ .cursor = cursorUpdate(0, .{ .color = .{ 0, 0, 0, 1 } }) },
        .{ .cursor = cursorUpdate(c.OT_CURSOR_MOUSE_POINTER, .{ .mouse_pointer = c.OT_MOUSE_POINTER_TEXT }), .status = c.OT_OK },
        .{ .cursor = cursorUpdate(0x1f, .{
            .x = 3,
            .y = 2,
            .visible = 1,
            .style = 3,
            .blinking = 1,
            .mouse_pointer = c.OT_MOUSE_POINTER_MAX,
            .color = .{ 1, 2, 3, 4 },
        }), .status = c.OT_OK },
    } ++ comptime kinds: {
        // Each terminal kind rejects an argument above its limit; at the limit it reaches admission.
        const resume_record = programResume(.{}, "tx");
        const kinds = .{
            .{ c.OT_CONTROL_CAPABILITY_RESPONSE, 0, "\x1b[?0u" }, .{ c.OT_CONTROL_TITLE, 0, "t" },
            .{ c.OT_CONTROL_MOUSE, 2, "" },                       .{ c.OT_CONTROL_KITTY_KEYBOARD_FLAGS, 31, "" },
            .{ c.OT_CONTROL_RESTORE_MODES, 0, "" },               .{ c.OT_CONTROL_QUERY_PIXEL_RESOLUTION, 1, "" },
            .{ c.OT_CONTROL_QUERY_THEME_COLORS, 1, "" },          .{ c.OT_CONTROL_RESET_BACKGROUND, 0, "" },
            .{ c.OT_CONTROL_PALETTE_QUERY, 1, "\x1b]10;?\x07" },
            .{ c.OT_CONTROL_PROGRAM_STATUS, 0, programStatus(.{
                .state = c.OT_PROGRAM_STATE_BLOCKED,
                .kind = c.OT_PROGRAM_KIND_AUTH,
                .fields = c.OT_PROGRAM_STATUS_PROGRESS,
                .progress = 100,
                .id_len = 1,
                .app_len = 2,
                .title_len = 3,
                .message_len = 4,
            }, "iaatttmmmm") },
            .{ c.OT_CONTROL_PROGRAM_RESUME, 0, resume_record },
        };
        var rows: [2 * kinds.len]Case = undefined;
        for (kinds, 0..) |kind, index| rows[2 * index ..][0..2].* = .{
            .{ .kind = kind[0], .argument = kind[1] + 1, .bytes = kind[2] },
            .{ .kind = kind[0], .argument = kind[1], .bytes = kind[2], .status = c.OT_INVALID_PHASE },
        };
        break :kinds rows;
    };
    for (cases) |case| {
        const options: c.ot_session_control_options = .{
            .struct_size = case.struct_size,
            .abi_version = case.abi_version,
            .kind = case.kind,
            .argument = case.argument,
            .reserved = case.reserved,
        };
        const bytes = if (case.cursor) |*update| std.mem.asBytes(update)[0..case.cursor_size] else case.bytes;
        const before = terminal.*;
        const status = ot_session_control(context, &id, &options, if (case.null_bytes) null else bytes.ptr, if (case.null_bytes) 1 else @intCast(bytes.len));
        try std.testing.expectEqual(case.status, status);
        if (status != c.OT_OK) try std.testing.expectEqualDeep(before, terminal.*);
    }
    try std.testing.expectEqual(@as(u32, c.OT_MOUSE_POINTER_MAX), @backingInt(terminal.getMousePointer()));
    try std.testing.expectEqual(@as(u8, 3), @backingInt(terminal.getCursorStyle().style));
    try std.testing.expect(terminal.getCursorStyle().blinking);
}

test "Context ABI Session environment attachment decodes interleaved entries and rejects the whole payload" {
    const context = try createTestContext(.{ .object_capacity = 1, .render_cells_max = 2 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const session = try context.core.createSession(.{});
    const id = handleToC(session);
    const Case = struct {
        entries: []const [2][]const u8 = &.{.{ "KEY", "value" }},
        struct_size: u32 = @sizeOf(c.ot_session_renderer_env_options),
        abi_version: u32 = c.OT_CONTEXT_ABI_VERSION,
        remote_mode: u32 = c.OT_SESSION_REMOTE_LOCAL,
        reserved: u32 = 0,
        entry_count: ?u32 = null,
        byte_count: ?u32 = null,
        // Bytes past the encoded entries; negative values truncate them.
        byte_delta: i32 = 0,
        null_payload: bool = false,
        status: c.ot_status = c.OT_INVALID_ARGUMENT,
    };
    const cases = [_]Case{
        .{ .struct_size = @sizeOf(c.ot_session_renderer_env_options) + 1 },
        .{ .abi_version = c.OT_CONTEXT_ABI_VERSION + 1, .status = c.OT_UNSUPPORTED_VERSION },
        .{ .reserved = 1 },
        .{ .remote_mode = c.OT_SESSION_REMOTE_REMOTE + 1 },
        .{ .entry_count = c.OT_SESSION_ENV_ENTRIES_MAX + 1 },
        .{ .byte_count = c.OT_SESSION_ENV_BYTES_MAX + 1 },
        .{ .null_payload = true },
        // Each entry is key length, value length, key bytes, value bytes.
        .{ .entry_count = 2 },
        .{ .byte_delta = -6 },
        .{ .byte_delta = -1 },
        .{ .byte_delta = 1 },
        .{ .entries = &.{.{ "", "value" }} },
        .{ .entries = &.{.{ "K=Y", "value" }} },
        .{ .entries = &.{.{ "K\x00Y", "value" }} },
        .{ .entries = &.{.{ "KEY", "va\x00ue" }} },
        .{ .entries = &.{.{ "\xff", "value" }} },
        .{ .entries = &.{.{ "KEY", "\xffvalue" }} },
        .{ .entries = &.{ .{ "KEY", "old" }, .{ "OTHER", "" }, .{ "KEY", "n\xc3\xbc" } }, .status = c.OT_OK },
    };
    for (cases) |case| {
        var payload: [64]u8 = @splat(0);
        var writer: std.Io.Writer = .fixed(&payload);
        for (case.entries) |entry| {
            try writer.writeInt(u32, @intCast(entry[0].len), .little);
            try writer.writeInt(u32, @intCast(entry[1].len), .little);
            try writer.writeAll(entry[0]);
            try writer.writeAll(entry[1]);
        }
        const encoded: i32 = @intCast(writer.buffered().len);
        const options: c.ot_session_renderer_env_options = .{
            .struct_size = case.struct_size,
            .abi_version = case.abi_version,
            .width = 2,
            .height = 1,
            .remote_mode = case.remote_mode,
            .entry_count = case.entry_count orelse @intCast(case.entries.len),
            .byte_count = case.byte_count orelse @intCast(encoded + case.byte_delta),
            .reserved = case.reserved,
        };
        const bytes: ?[*]const u8 = if (case.null_payload) null else &payload;
        try std.testing.expectEqual(case.status, ot_session_attach_renderer_with_env(context, &id, &options, bytes));
        const attached = (try context.core.raw().getSession(session)).renderer;
        try std.testing.expectEqual(case.status == c.OT_OK, attached != null);
    }
    const environment = (try context.core.raw().getSessionRenderer(session)).terminal.opts.env_map.?;
    try std.testing.expectEqual(@as(usize, 2), environment.count());
    try std.testing.expectEqualStrings("n\xc3\xbc", environment.get("KEY").?);
}

test "Context ABI Session setup and capability records validate before changing state" {
    const context = try createTestContext(.{ .object_capacity = 3, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const unattached = handleToC(try context.core.createSession(.{}));
    const session = try context.core.createSession(.{ .chunk_size = 4096, .chunk_count = 3, .span_capacity = 3, .control_capacity = 4096 });
    try context.core.attachSessionRenderer(session, 4, 2, .{ .remote_mode = .remote });
    const id = handleToC(session);
    const value = try context.core.raw().getSession(session);
    const cli = value.renderer.?;

    var capabilities = std.mem.zeroes(c.ot_session_capabilities);
    capabilities.struct_size = @sizeOf(c.ot_session_capabilities) + 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_get_capabilities(context, &id, &capabilities));
    capabilities.struct_size -= 1;
    capabilities.abi_version = c.OT_CONTEXT_ABI_VERSION + 1;
    try std.testing.expectEqual(c.OT_UNSUPPORTED_VERSION, ot_session_get_capabilities(context, &id, &capabilities));
    capabilities.abi_version -= 1;
    const rejected = capabilities;
    try std.testing.expectEqual(c.OT_RENDERER_NOT_ATTACHED, ot_session_get_capabilities(context, &unattached, &capabilities));
    try std.testing.expectEqualDeep(rejected, capabilities);
    // Every capability owns one distinct flag.
    var seen: u32 = 0;
    const caps_info = @typeInfo(@TypeOf(cli.terminal.caps)).@"struct";
    inline for (caps_info.field_names, caps_info.field_types) |name, Field| {
        if (Field != bool) continue;
        const saved = cli.terminal.caps;
        defer cli.terminal.caps = saved;
        cli.terminal.caps = .{};
        @field(cli.terminal.caps, name) = true;
        try std.testing.expectEqual(c.OT_OK, ot_session_get_capabilities(context, &id, &capabilities));
        try std.testing.expectEqual(@as(u32, 1), @popCount(capabilities.flags));
        try std.testing.expect(seen & capabilities.flags == 0);
        seen |= capabilities.flags;
    }
    try std.testing.expectEqual(@as(u32, 18), @popCount(seen));
    cli.terminal.processCapabilityResponse("\x1bP>|kitty(0.40.1)\x1b\\");
    try std.testing.expectEqual(c.OT_OK, ot_session_get_capabilities(context, &id, &capabilities));
    try std.testing.expectEqualStrings("kitty", capabilities.term_name[0..capabilities.term_name_len]);
    try std.testing.expectEqualStrings("0.40.1", capabilities.term_version[0..capabilities.term_version_len]);
    try std.testing.expectEqual(@as(u32, 1), capabilities.term_from_xtversion);
    try std.testing.expect(std.mem.allEqual(u8, capabilities.term_name[capabilities.term_name_len..], 0));

    // Drawing semantics are tested on Context; these rows cover the C wrapper.
    const source = handleToC(try context.core.createBuffer(2, 1, .{}));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_draw_buffer(context, &id, null, 0, 0));
    try std.testing.expectEqual(c.OT_OK, ot_session_draw_buffer(context, &id, &source, 2, 1));

    const valid: c.ot_session_terminal_options = .{
        .struct_size = @sizeOf(c.ot_session_terminal_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .flags = c.OT_TERMINAL_ALTERNATE_SCREEN | c.OT_TERMINAL_MOUSE | c.OT_TERMINAL_CLEAR_ON_CLOSE |
            c.OT_TERMINAL_REPLY_SENTINEL | c.OT_TERMINAL_SYNC_NEVER | c.OT_TERMINAL_HOST_MULTIPLEXER,
        .kitty_keyboard_flags = 31,
    };
    var invalid: [5]c.ot_session_terminal_options = @splat(valid);
    invalid[0].struct_size += 1;
    invalid[1].abi_version += 1;
    invalid[2].flags |= c.OT_TERMINAL_HOST_MULTIPLEXER << 1;
    invalid[3].kitty_keyboard_flags = 32;
    invalid[4].flags |= c.OT_TERMINAL_SYNC_ALWAYS | c.OT_TERMINAL_SYNC_NEVER;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_setup_terminal(context, &id, null));
    for (invalid, 0..) |options, index| {
        const expected = if (index == 1) c.OT_UNSUPPORTED_VERSION else c.OT_INVALID_ARGUMENT;
        try std.testing.expectEqual(expected, ot_session_setup_terminal(context, &id, &options));
        try std.testing.expectEqual(.uninitialized, value.getTerminalState().phase);
    }
    try std.testing.expectEqual(c.OT_OK, ot_session_setup_terminal(context, &id, &valid));
    try std.testing.expect(cli.useAlternateScreen and cli.clearOnShutdown and cli.terminal.reply_sentinel);
    try std.testing.expect(value.lifecycle.mouse and !value.lifecycle.mouse_movement);
    try std.testing.expectEqual(@as(u8, 31), cli.terminal.opts.kitty_keyboard_flags);
    try std.testing.expect(cli.terminal.synchronized_output == .never and cli.terminal.multiplexer_on_host);
    value.cancel();
}

/// Pointee of a scene wrapper's record or output argument. Borrowed handles, arrays, and
/// callbacks have none and stay NULL.
fn ScenePointee(comptime P: type) ?type {
    const info = @typeInfo(P);
    if (info != .optional or @typeInfo(info.optional.child) != .pointer) return null;
    const pointer = @typeInfo(info.optional.child).pointer;
    if (pointer.size != .one or @typeInfo(pointer.child) == .@"fn") return null;
    return if (!pointer.attrs.@"const" or isSceneRecord(pointer.child)) pointer.child else null;
}

fn isSceneRecord(comptime T: type) bool {
    return @typeInfo(T) == .@"struct" and @hasField(T, "struct_size");
}

/// Calls `wrapper` with otherwise valid empty arguments (zeroed records with size and version,
/// 0xa5-filled outputs, NULL arrays, and scalar `fill`). Rows 0-7 break admission or the primary
/// handle; the rest break one pointer argument each (NULL, size, version, reserved). Reads stay
/// admitted while a measure callback runs. A rejection leaves every record and output unchanged.
fn expectSceneWrapperRules(comptime wrapper: anytype, comptime read: bool, context: *ContextHandle, handles: *const [4]c.ot_handle, fill: u32) !void {
    const params = @typeInfo(@TypeOf(wrapper)).@"fn".param_types;
    for (0..8 + 4 * params.len) |row| {
        var args: std.meta.ArgsTuple(@TypeOf(wrapper)) = undefined;
        var storage: [params.len][256]u8 align(8) = @splat(@splat(0));
        args[0] = if (row == 0) null else context;
        args[1] = if (row == 4) null else &handles[if (row > 4 and row < 8) row - 4 else 0];
        var expected: ?c.ot_status = switch (row) {
            0, 4 => c.OT_INVALID_ARGUMENT,
            1 => c.OT_WRONG_THREAD,
            2 => c.OT_CONTEXT_BUSY,
            3 => if (read) c.OT_OK else c.OT_CONTEXT_BUSY,
            5 => c.OT_WRONG_KIND,
            6 => c.OT_STALE_HANDLE,
            7 => c.OT_WRONG_CONTEXT,
            else => null,
        };
        inline for (params[2..], 2..) |param, index| {
            if (comptime ScenePointee(param.?)) |T| {
                comptime std.debug.assert(@sizeOf(T) <= 256);
                const record: *T = @ptrCast(@alignCast(&storage[index]));
                if (!@typeInfo(@typeInfo(param.?).optional.child).pointer.attrs.@"const") @memset(&storage[index], 0xa5);
                const is_record = comptime isSceneRecord(T);
                if (is_record) record.struct_size = @sizeOf(T);
                if (is_record) record.abi_version = c.OT_CONTEXT_ABI_VERSION;
                args[index] = record;
                if (row >= 8 and (row - 8) / 4 == index) switch ((row - 8) % 4) {
                    0 => {
                        args[index] = null;
                        expected = c.OT_INVALID_ARGUMENT;
                    },
                    1 => if (is_record) {
                        record.struct_size += 1;
                        expected = c.OT_INVALID_ARGUMENT;
                    },
                    2 => if (is_record) {
                        record.abi_version += 1;
                        expected = c.OT_UNSUPPORTED_VERSION;
                    },
                    else => if (comptime is_record and @typeInfo(param.?).optional.child == *const T and @hasField(T, "reserved")) {
                        record.reserved = 1;
                        expected = c.OT_INVALID_ARGUMENT;
                    },
                };
            } else args[index] = switch (@typeInfo(param.?)) {
                .optional => null,
                .float => @floatFromInt(fill),
                .int => @intCast(fill),
                else => fill,
            };
        }
        const want = expected orelse continue;
        context.owner_thread += @intFromBool(row == 1);
        context.core.mutating = row == 2 or row == 3;
        context.core.scene_measuring = row == 3;
        const before = storage;
        const status = @call(.auto, wrapper, args);
        context.owner_thread -= @intFromBool(row == 1);
        context.core.mutating = false;
        context.core.scene_measuring = false;
        try std.testing.expectEqual(want, status);
        if (status != c.OT_OK) try std.testing.expectEqualSlices(u8, std.mem.asBytes(&before), std.mem.asBytes(&storage));
    }
}

test "Scene ABI wrappers share admission handle and record rules and keep outputs on rejection" {
    const handle = try createTestContext(.{ .object_capacity = 8, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const core = handle.core;
    const session = try core.createSession(.{});
    try core.attachSessionRenderer(session, 4, 2, .{ .remote_mode = .remote });
    _ = try core.sceneCreateNode(session, c.OT_SCENE_ROOT, 1);
    const ended = try core.createSession(.{});
    try core.destroy(ended);
    const destroyed = try core.sceneCreateNode(session, c.OT_SCENE_TEXT, 2);
    try core.sceneDestroyNode(destroyed);
    const text = try core.sceneCreateNode(session, c.OT_SCENE_TEXT, 3);
    // Live, wrong-kind, stale, and foreign primary handles.
    var nodes = [4]c.ot_handle{ handleToC(text), handleToC(session), handleToC(destroyed), handleToC(text) };
    var sessions = [4]c.ot_handle{ handleToC(session), handleToC(text), handleToC(ended), handleToC(session) };
    nodes[3].context_id += 1;
    sessions[3].context_id += 1;
    inline for (.{
        ot_scene_destroy_node,       ot_scene_move_node,     ot_scene_set_measure,      ot_scene_mark_dirty,
        ot_scene_set_style,          ot_scene_set_paint,     ot_scene_set_surface,      ot_scene_set_box_details,
        ot_scene_set_viewport,       ot_scene_set_focus,     ot_scene_set_slider,       ot_scene_get_slider_thumb,
        ot_scene_set_arrow,          ot_scene_set_text,      ot_scene_set_styled_text,  ot_scene_set_text_options,
        ot_scene_set_text_selection, ot_scene_set_hooks,     ot_scene_set_editor_view,  ot_scene_set_editor_options,
        ot_scene_set_image,          ot_scene_set_scroll,    ot_scene_set_scroll_arrow, ot_scene_set_crop,
        ot_scene_clear_children,     ot_scene_set_box_sides,
    }) |wrapper| {
        try expectSceneWrapperRules(wrapper, false, handle, &nodes, 0);
    }
    inline for (.{
        ot_scene_has_measure,       ot_scene_get_style,        ot_scene_get_layout,    ot_scene_get_text_selection,
        ot_scene_get_selected_text, ot_scene_get_text,         ot_scene_get_text_info, ot_scene_get_text_lines,
        ot_scene_reaches_hooks,     ot_scene_get_text_byte_at, ot_scene_painted,
    }) |wrapper| {
        try expectSceneWrapperRules(wrapper, true, handle, &nodes, 0);
    }
    // Creation takes the Session handle; kind and number 1 are valid.
    try expectSceneWrapperRules(ot_scene_create_node, false, handle, &sessions, 1);
}

test "Scene scroll ABI validates options, targets, and the scroll node's style and binding rules" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 8, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?.core;
    const session = try owner.createSession(.{});
    try owner.attachSessionRenderer(session, 4, 2, .{ .remote_mode = .remote });
    const root = handleToC(try owner.sceneCreateNode(session, 0, 1));
    const box = handleToC(try owner.sceneCreateNode(session, 1, 2));
    const parent = handleToC(try owner.sceneCreateNode(session, 1, 3));
    try owner.sceneMoveNode(handleFromC(box), handleFromC(parent), 0);
    var options = std.mem.zeroes(c.ot_scene_scroll_options);
    options.struct_size = @sizeOf(c.ot_scene_scroll_options);
    options.abi_version = c.OT_CONTEXT_ABI_VERSION;
    options.axes = c.OT_SCENE_SCROLL_Y;
    for (&options.bars) |*bar| bar.thickness = 1;
    var state = std.mem.zeroes(c.ot_scene_scroll_state);
    state.struct_size = @sizeOf(c.ot_scene_scroll_state);
    state.abi_version = c.OT_CONTEXT_ABI_VERSION;
    // Only a box without children takes the first options, and every field is checked.
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_scroll(handle, &parent, &options));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_scroll(handle, &root, &options));
    for (0..6) |field| {
        var invalid = options;
        switch (field) {
            0 => invalid.culling = 2,
            1 => invalid.fills = 8,
            2 => invalid.follow = 5,
            3 => invalid.padding[1] = 0.5,
            4 => invalid.bars[0].thickness = 0,
            else => invalid.bars[1].reserved = 1,
        }
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_scroll(handle, &box, &invalid));
    }
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_get_scroll(handle, &box, &state));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_scroll_to(handle, &box, 0, 0, 0, &state));
    var stale = box;
    stale.generation += 1;
    var foreign = box;
    foreign.context_id += 1;
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_scene_scroll_to(handle, &stale, 0, 0, 0, null));
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_scene_scroll_to(handle, &foreign, 0, 0, 0, null));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_scroll(handle, &box, &options));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_scroll(handle, &box, &options));
    // NaN and unknown flags reject; NULL output is allowed; a short output record rejects.
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_scroll_to(handle, &box, std.math.nan(f64), 0, 0, &state));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_scroll_to(handle, &box, 0, 0, 8, &state));
    try std.testing.expectEqual(c.OT_OK, ot_scene_scroll_to(handle, &box, std.math.inf(f64), 0, c.OT_SCENE_SCROLL_RELATIVE_X, null));
    state.struct_size -= 8;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_get_scroll(handle, &box, &state));
    state.struct_size += 8;
    try std.testing.expectEqual(c.OT_OK, ot_scene_scroll_to(handle, &box, 3, -1, c.OT_SCENE_SCROLL_REAPPLY, &state));
    try std.testing.expectEqual(@as(u32, 1), state.stuck);
    try std.testing.expectEqual([2]f64{ 0, 0 }, state.offset);
    // Requests: the target must be in the subtree (not the node itself), INTO_VIEW needs one,
    // LAYOUT takes none, and only INTO_VIEW takes an alignment or inset.
    const child = handleToC(try owner.sceneCreateNode(session, 1, 4));
    try owner.sceneMoveNode(handleFromC(child), handleFromC(box), 0);
    for ([_]struct { c.ot_status, u32, ?*const c.ot_handle, u32, u32 }{
        .{ c.OT_INVALID_ARGUMENT, c.OT_SCENE_SCROLL_REQUEST_INTO_VIEW, null, 0, 0 },
        .{ c.OT_INVALID_ARGUMENT, c.OT_SCENE_SCROLL_REQUEST_INTO_VIEW, &box, 0, 0 },
        .{ c.OT_INVALID_ARGUMENT, c.OT_SCENE_SCROLL_REQUEST_INTO_VIEW, &parent, 0, 0 },
        .{ c.OT_INVALID_ARGUMENT, c.OT_SCENE_SCROLL_REQUEST_INTO_VIEW, &child, 3, 0 },
        .{ c.OT_INVALID_ARGUMENT, c.OT_SCENE_SCROLL_REQUEST_ANCHOR, &child, 1, 0 },
        .{ c.OT_INVALID_ARGUMENT, c.OT_SCENE_SCROLL_REQUEST_LAYOUT, null, 0, 1 },
        .{ c.OT_INVALID_ARGUMENT, c.OT_SCENE_SCROLL_REQUEST_LAYOUT, &child, 0, 0 },
        .{ c.OT_INVALID_ARGUMENT, 3, null, 0, 0 },
        .{ c.OT_STALE_HANDLE, c.OT_SCENE_SCROLL_REQUEST_ANCHOR, &stale, 0, 0 },
        .{ c.OT_OK, c.OT_SCENE_SCROLL_REQUEST_INTO_VIEW, &child, c.OT_SCENE_SCROLL_ALIGN_END, 2 },
        .{ c.OT_OK, c.OT_SCENE_SCROLL_REQUEST_ANCHOR, &child, 0, 0 },
        .{ c.OT_OK, c.OT_SCENE_SCROLL_REQUEST_ANCHOR, null, 0, 0 },
        .{ c.OT_OK, c.OT_SCENE_SCROLL_REQUEST_LAYOUT, null, 0, 0 },
    }) |row| try std.testing.expectEqual(row[0], ot_scene_scroll_request(handle, &box, row[1], row[2], row[3], row[4], &state));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_scroll_request(handle, &parent, c.OT_SCENE_SCROLL_REQUEST_LAYOUT, null, 0, 0, null));
    try owner.sceneDestroyNode(handleFromC(child));
    // The box's padding holds the gutters; content styles need a scroll node.
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_style(handle, &box, c.OT_STYLE_VALUE, c.OT_STYLE_VALUE_PADDING, 0, 1, 1, 0));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_style(handle, &box, c.OT_STYLE_VALUE, c.OT_STYLE_VALUE_PADDING, 0, 1, 1, c.OT_STYLE_CONTENT));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_style(handle, &box, c.OT_STYLE_ENUM, c.OT_STYLE_ENUM_DISPLAY, 0, 0, 1, c.OT_STYLE_CONTENT));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_style(handle, &parent, c.OT_STYLE_DIMENSION, 0, 0, 1, 1, c.OT_STYLE_CONTENT | c.OT_STYLE_DISABLE_FLEX_SHRINK));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_viewport(handle, &box, &root));
    try std.testing.expectError(error.InvalidOptions, owner.sceneSetHooks(handleFromC(parent), c.OT_SCENE_HOOK_SCROLL, 1, 0, 0));
    var arrow = std.mem.zeroes(c.ot_scene_arrow_options);
    arrow.struct_size = @sizeOf(c.ot_scene_arrow_options);
    arrow.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_scroll_arrow(handle, &box, 2, 0, &arrow, null, 0));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_scroll_arrow(handle, &parent, 0, 0, &arrow, null, 0));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_scroll_arrow(handle, &box, 0, 1, &arrow, "+", 1));
}

test "Scene viewport and focus ABI validate copied bindings and expanded paint records" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?.core;
    const session = try owner.createSession(.{});
    try owner.attachSessionRenderer(session, 4, 2, .{ .remote_mode = .remote });
    const root = try owner.sceneCreateNode(session, 0, 1);
    const box = try owner.sceneCreateNode(session, 1, 2);
    const node = handleToC(box);
    var viewport = handleToC(root);
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_viewport(handle, &viewport, &node));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_viewport(handle, &node, &viewport));
    viewport.generation += 1;
    try std.testing.expectEqual(root, (try owner.raw().getRenderable(box)).scene_node.?.viewport.?);
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_scene_set_viewport(handle, &node, &viewport));
    try std.testing.expectEqual(root, (try owner.raw().getRenderable(box)).scene_node.?.viewport.?);
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_viewport(handle, &node, null));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_focus(handle, &node, 2));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_focus(handle, &node, 1));
    try std.testing.expectEqual(box, (try owner.raw().getSession(session)).scene.?.focus.?);

    var paint = std.mem.zeroes(c.ot_scene_paint_options);
    paint.struct_size = @sizeOf(c.ot_scene_paint_options);
    paint.abi_version = c.OT_CONTEXT_ABI_VERSION;
    paint.opacity = 1;
    paint.focusable = 1;
    paint.focused_border_color = .{ 12, 34, 56, 255 };
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_paint(handle, &node, &paint));
    const accepted = (try owner.raw().getRenderable(box)).scene_node.?.paint;
    try std.testing.expect(accepted.focusable);
    try std.testing.expectEqual(paint.focused_border_color, accepted.focusedBorderColor);
    paint.focusable = 2;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_paint(handle, &node, &paint));
    try std.testing.expectEqualDeep(accepted, (try owner.raw().getRenderable(box)).scene_node.?.paint);
    try owner.cancelSession(session);
    try std.testing.expectEqual(c.OT_SESSION_CLOSED, ot_scene_set_focus(handle, &node, 1));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_focus(handle, &node, 0));
    try std.testing.expect((try owner.raw().getSession(session)).scene.?.focus == null);
}

test "Scene Slider and Arrow ABI validate fixed records without changing accepted state or outputs" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?.core;
    const session = try owner.createSession(.{});
    try owner.attachSessionRenderer(session, 4, 2, .{ .remote_mode = .remote });
    const id = handleToC(session);
    var root: c.ot_handle = undefined;
    var slider: c.ot_handle = undefined;
    var arrow: c.ot_handle = undefined;
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &id, c.OT_SCENE_ROOT, 1, &root));
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &id, c.OT_SCENE_SLIDER, 2, &slider));
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &id, c.OT_SCENE_ARROW, 3, &arrow));
    try owner.sceneSetHooks(handleFromC(slider), 0, 2, 4.25, 1);
    const slider_options: c.ot_scene_slider_options = .{
        .struct_size = @sizeOf(c.ot_scene_slider_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .orientation = 0,
        .reserved = 0,
        .min = 0.125,
        .max = 7.125,
        .value = 1.125,
        .viewport_size = 3,
        .foreground = .{ 10, 20, 30, 40 },
        .background = .{ 50, 60, 70, 80 },
    };
    const arrow_options: c.ot_scene_arrow_options = .{
        .struct_size = @sizeOf(c.ot_scene_arrow_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .direction = 3,
        .attributes = 7,
        .foreground = .{ 90, 100, 110, 120 },
        .background = .{ 130, 140, 150, 160 },
    };
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_slider(handle, &slider, &slider_options));
    try owner.sceneSetHooks(handleFromC(slider), 0, 3, 10, 1);
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_arrow(handle, &arrow, &arrow_options, null, 0));
    const accepted_slider = (try owner.raw().getRenderable(handleFromC(slider))).scene_node.?.control.slider;
    const accepted_arrow = (try owner.raw().getRenderable(handleFromC(arrow))).scene_node.?.control.arrow;
    try std.testing.expectEqual(@as(f64, 0.125), accepted_slider.min);
    try std.testing.expectEqual(slider_options.foreground, accepted_slider.foreground);
    try std.testing.expectEqual(arrow_options.background, accepted_arrow.background);
    var output: c.ot_scene_slider_thumb = .{
        .struct_size = @sizeOf(c.ot_scene_slider_thumb),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .size = 999,
        .start = 999,
    };
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_slider_thumb(handle, &slider, &output));
    try std.testing.expectEqual(@as(f64, 2), output.size);
    try std.testing.expectEqual(@as(f64, 1), output.start);
    const before = output;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_arrow(handle, &arrow, &arrow_options, null, 1));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_slider(handle, &arrow, &slider_options));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_arrow(handle, &slider, &arrow_options, null, 0));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_get_slider_thumb(handle, &root, &output));
    try std.testing.expectEqualDeep(before, output);
    // Arithmetic the thumb cannot represent is rejected for both the hook and layout dimensions.
    for ([_]scene.SliderOptions{
        .{ .orientation = 2 },
        .{ .min = std.math.nan(f64) },
        .{ .max = std.math.inf(f64) },
        .{ .value = std.math.nan(f64) },
        .{ .viewport_size = -std.math.inf(f64) },
        .{ .min = -std.math.floatMax(f64), .max = std.math.floatMax(f64) },
        .{ .min = -std.math.floatMax(f64), .max = 0, .value = std.math.floatMax(f64) },
        .{ .max = std.math.floatMax(f64), .viewport_size = std.math.floatMax(f64) },
        .{ .max = 5e-324, .value = 1 },
        .{ .max = 1, .value = std.math.floatMax(f64), .viewport_size = 1 },
    }) |invalid| try std.testing.expectError(error.InvalidOptions, owner.sceneSetSlider(handleFromC(slider), invalid));
    try std.testing.expectError(error.InvalidOptions, owner.sceneSetArrow(handleFromC(arrow), .{ .direction = 4 }));
    try std.testing.expectError(error.InvalidOptions, owner.sceneSetArrow(handleFromC(arrow), .{ .attributes = 256 }));
    try std.testing.expectEqualDeep(accepted_slider, (try owner.raw().getRenderable(handleFromC(slider))).scene_node.?.control.slider);
    try std.testing.expectEqualDeep(accepted_arrow, (try owner.raw().getRenderable(handleFromC(arrow))).scene_node.?.control.arrow);
}

test "Scene frame geometry reports delivered observations without expanding ticket authority" {
    var owner: ContextHandle = .{ .gpa = .init, .io_threaded = .init_single_threaded, .core = undefined, .owner_thread = std.Thread.getCurrentId() };
    defer owner.io_threaded.deinit();
    owner.core = try Context.init(std.testing.allocator, owner.io_threaded.io(), .{});
    defer owner.core.deinit() catch unreachable;
    const session = try owner.core.createSession(.{});
    try owner.core.attachSessionRenderer(session, 6, 3, .{ .remote_mode = .remote });
    const id = handleToC(session);
    const root = try owner.core.sceneCreateNode(session, 0, 1);
    const box = try owner.core.sceneCreateNode(session, 1, 2);
    try owner.core.sceneMoveNode(box, root, 0);
    try owner.core.sceneSetHooks(root, 1 | 2, 1, 0, 0);
    try owner.core.sceneSetHooks(box, 8 | 16, 1, 0, 0);
    const config: c.ot_scene_frame_options = .{
        .struct_size = @sizeOf(c.ot_scene_frame_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .background = .{ 0, 0, 0, 255 },
        .use_mouse = 0,
        .excluded_hit_num = 0,
        .max_layout_rounds = 8,
        .max_host_requests = 8,
        .preserve_unwritten = 0,
    };
    var output = std.mem.zeroes(c.ot_scene_frame_request);
    output.struct_size = @sizeOf(c.ot_scene_frame_request);
    output.abi_version = c.OT_CONTEXT_ABI_VERSION;
    var geometry = std.mem.zeroes(c.ot_scene_frame_geometry);
    geometry.struct_size = @sizeOf(c.ot_scene_frame_geometry);
    geometry.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_step_with_geometry(&owner, &id, null, &config, null, 0, &output, null));
    geometry.reserved = 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_step_with_geometry(&owner, &id, null, &config, null, 0, &output, &geometry));
    geometry.reserved = 0;
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(&owner, &id, null, &config, null, 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_SCENE_FRAME_UPDATE, output.kind);
    try std.testing.expectEqual(@as(f32, 6), geometry.paint.width);
    try std.testing.expectEqual(@as(f32, 0), geometry.public_layout.width);
    const update = output;
    const snapshot = geometry;
    geometry.abi_version += 1;
    try std.testing.expectEqual(c.OT_UNSUPPORTED_VERSION, ot_scene_frame_step_with_geometry(&owner, &id, &update, &config, null, 0, &output, &geometry));
    try std.testing.expectEqualDeep(update, output);
    geometry = snapshot;
    const empty: [1]u64 = .{0};
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_step_with_geometry(&owner, &id, &output, &config, @ptrCast(&empty), 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(&owner, &id, &output, &config, null, 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_SCENE_FRAME_RESIZE, output.kind);
    try std.testing.expectEqual(@as(f32, 6), geometry.public_layout.width);
    try std.testing.expectEqual(@as(u32, 3), geometry.flags);
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(&owner, &id, &output, &config, null, 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_SCENE_FRAME_RECORD, output.kind);
    try std.testing.expectEqual(@as(u32, 0), geometry.flags);
    try std.testing.expectEqualDeep(std.mem.zeroes(c.ot_scene_layout), geometry.paint);
    try std.testing.expectEqualDeep(std.mem.zeroes(c.ot_scene_layout), geometry.public_layout);
    var slots: [2]c.ot_scene_paint_slot = undefined;
    var count: u32 = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_get_paint_slots(&owner, &id, &output, null, 1, &count));
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_get_paint_slots(&owner, &id, &output, null, 0, &count));
    try std.testing.expectEqual(@as(u32, 1), count);
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_get_paint_slots(&owner, &id, &output, &slots, slots.len, &count));
    try std.testing.expectEqualDeep(handleToC(box), slots[0].node);
    try std.testing.expectEqual(@as(u32, 2), slots[0].num);
    try std.testing.expectEqual(@as(u32, 8 | 16), slots[0].hooks);
    try std.testing.expectEqual(@as(u32, c.OT_SCENE_GEOMETRY_PAINT | c.OT_SCENE_GEOMETRY_PUBLIC), slots[0].flags);
    try std.testing.expectEqual(@as(f32, 6), slots[0].paint.width);
    try std.testing.expectEqual(@as(f32, 6), slots[0].public_layout.width);
    try std.testing.expectEqual(@as(u32, 6), slots[0].clip_width);
    try std.testing.expectEqual(@as(f32, 1), slots[0].opacity);
    var stale = output;
    stale.request_id += 1;
    try std.testing.expectEqual(c.OT_STALE_FRAME, ot_scene_frame_get_paint_slots(&owner, &id, &stale, &slots, slots.len, &count));
    try owner.core.sceneDestroyNode(box);
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(&owner, &id, &output, &config, null, 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_SCENE_FRAME_DONE, output.kind);
    try std.testing.expectEqual(@as(u32, 0), geometry.flags);
    try owner.core.sceneFrameCancel(session, output.frame_id);
}

test "Scene feedback ABI validates records and preserves the pending ticket on rejection" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 18 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?;
    const session = try owner.core.createSession(.{});
    try owner.core.attachSessionRenderer(session, 6, 3, .{ .remote_mode = .remote });
    const id = handleToC(session);
    var root: c.ot_handle = undefined;
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &id, 0, 1, &root));
    var hooks: c.ot_scene_hooks = .{
        .struct_size = @sizeOf(c.ot_scene_hooks),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .flags = 3,
        .reserved = 1,
        .generation = 1,
        .initial_width = 0,
        .initial_height = 0,
    };
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_hooks(handle, &root, &hooks));
    hooks.reserved = 0;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_hooks(handle, &root, &hooks));
    var config: c.ot_scene_frame_options = .{
        .struct_size = @sizeOf(c.ot_scene_frame_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .background = .{ 0, 0, 0, 255 },
        .use_mouse = 1,
        .excluded_hit_num = 0,
        .max_layout_rounds = 1,
        .max_host_requests = 8,
        .preserve_unwritten = 0,
    };
    var output = std.mem.zeroes(c.ot_scene_frame_request);
    output.struct_size = @sizeOf(c.ot_scene_frame_request);
    output.abi_version = c.OT_CONTEXT_ABI_VERSION;
    output.width = 999;
    var geometry = std.mem.zeroes(c.ot_scene_frame_geometry);
    geometry.struct_size = @sizeOf(c.ot_scene_frame_geometry);
    geometry.abi_version = c.OT_CONTEXT_ABI_VERSION;
    const sentinel = output;
    config.preserve_unwritten = 2;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_step_with_geometry(handle, &id, null, &config, null, 0, &output, &geometry));
    try std.testing.expectEqualDeep(sentinel, output);
    config.preserve_unwritten = 0;
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(handle, &id, null, &config, null, 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_SCENE_FRAME_UPDATE, output.kind);
    try std.testing.expectEqual(@as(u32, 6), output.width);
    const first = output;
    var invalid = first;
    invalid.reserved[1] = 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_step_with_geometry(handle, &id, &invalid, &config, null, 0, &output, &geometry));
    try std.testing.expectEqualDeep(first, output);
    invalid = first;
    invalid.struct_size -= 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_step_with_geometry(handle, &id, &invalid, &config, null, 0, &output, &geometry));
    invalid = first;
    invalid.abi_version += 1;
    try std.testing.expectEqual(c.OT_UNSUPPORTED_VERSION, ot_scene_frame_step_with_geometry(handle, &id, &invalid, &config, null, 0, &output, &geometry));
    // Version 1 bindings passed max_work_items before the recording; their records are rejected, not misread.
    var stale = config;
    stale.abi_version = 1;
    try std.testing.expectEqual(c.OT_UNSUPPORTED_VERSION, ot_scene_frame_step_with_geometry(handle, &id, &first, &stale, null, 0, &output, &geometry));
    invalid = first;
    invalid.hook_generation += 1;
    try std.testing.expectEqual(c.OT_STALE_FRAME, ot_scene_frame_step_with_geometry(handle, &id, &invalid, &config, null, 0, &output, &geometry));
    config.max_layout_rounds = 2;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_frame_step_with_geometry(handle, &id, &first, &config, null, 0, &output, &geometry));
    config.max_layout_rounds = 1;
    try std.testing.expectEqualDeep(first, output);
    var render_status: u32 = 999;
    try std.testing.expectEqual(c.OT_FRAME_BUSY, ot_session_render(handle, &id, 1, &render_status));
    try std.testing.expectEqual(@as(u32, 999), render_status);
    // An in-place acknowledgement is valid: input is copied before output publication.
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(handle, &id, &output, &config, null, 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_SCENE_FRAME_RESIZE, output.kind);
    const second = output;
    try std.testing.expectEqual(c.OT_STALE_FRAME, ot_scene_frame_step_with_geometry(handle, &id, &first, &config, null, 0, &output, &geometry));
    try std.testing.expectEqualDeep(second, output);
    try std.testing.expectEqual(c.OT_STALE_FRAME, ot_scene_frame_cancel(handle, &id, output.frame_id + 1));
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_cancel(handle, &id, output.frame_id));
    try std.testing.expectEqual(c.OT_STALE_FRAME, ot_scene_frame_step_with_geometry(handle, &id, &second, &config, null, 0, &output, &geometry));
    hooks.flags = 1;
    hooks.generation = 2;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_hooks(handle, &root, &hooks));
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_step_with_geometry(handle, &id, null, &config, null, 0, &output, &geometry));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_style(handle, &root, 4, 0, 0, 1, 3, 1));
    const before_limit = output;
    try std.testing.expectEqual(c.OT_LAYOUT_LIMIT, ot_scene_frame_step_with_geometry(handle, &id, &output, &config, null, 0, &output, &geometry));
    try std.testing.expectEqualDeep(before_limit, output);
    try std.testing.expectEqual(@as(u64, 0), (try owner.core.sceneGetStats(session)).frameCount);
}

test "Scene ABI custom measurement checks identity reentry and registration lifetime" {
    const Probe = struct {
        var owner: *ContextHandle = undefined;
        var expected: c.ot_handle = undefined;
        var calls: u32 = 0;
        var read_status: c.ot_status = c.OT_INTERNAL_ERROR;
        var paint_layout_status: c.ot_status = c.OT_INTERNAL_ERROR;
        var write_status: c.ot_status = c.OT_OK;
        var destroy_status: c.ot_status = c.OT_OK;

        fn measure(context_id: u64, slot: u32, generation: u32, _: f32, _: u32, _: f32, _: u32, result: [*c]f32) callconv(.c) void {
            std.debug.assert(context_id == expected.context_id and slot == expected.slot and generation == expected.generation);
            calls += 1;
            var style: c.ot_scene_style_value = .{ .struct_size = @sizeOf(c.ot_scene_style_value), .abi_version = c.OT_CONTEXT_ABI_VERSION, .unit = 0, .value = 0 };
            read_status = ot_scene_get_style(owner, &expected, 0, 9, 0, &style);
            var layout = std.mem.zeroes(c.ot_scene_layout);
            layout.struct_size = @sizeOf(c.ot_scene_layout);
            layout.abi_version = c.OT_CONTEXT_ABI_VERSION;
            paint_layout_status = ot_scene_get_layout(owner, &expected, 2, &layout);
            write_status = ot_scene_set_style(owner, &expected, 4, 0, 0, 1, 99, 0);
            destroy_status = ot_context_destroy(owner);
            result[0] = 2;
            result[1] = 1;
        }
    };
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?;
    const session = try owner.core.createSession(.{});
    try owner.core.attachSessionRenderer(session, 4, 2, .{ .remote_mode = .remote });
    const session_c = handleToC(session);
    var root: c.ot_handle = undefined;
    var leaf: c.ot_handle = undefined;
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &session_c, 0, 1, &root));
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &session_c, 1, 2, &leaf));
    try std.testing.expectEqual(c.OT_OK, ot_scene_move_node(handle, &leaf, &root, 0));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_measure(handle, &root, &Probe.measure));
    try std.testing.expectEqual(@as(u32, 0), owner.core.scene_measures.count());
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_measure(handle, &leaf, &Probe.measure));
    Probe.owner = owner;
    Probe.expected = leaf;
    Probe.calls = 0;
    var frame = std.mem.zeroes(c.ot_scene_frame_request);
    frame.struct_size = @sizeOf(c.ot_scene_frame_request);
    frame.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, ot_scene_paint(handle, &session_c, &.{ 0, 0, 0, 255 }, 0, 0, &frame));
    try std.testing.expect(Probe.calls > 0);
    try std.testing.expectEqual(c.OT_OK, Probe.read_status);
    try std.testing.expectEqual(c.OT_OK, Probe.paint_layout_status);
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, Probe.write_status);
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, Probe.destroy_status);
    const calls = Probe.calls;
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_cancel(handle, &session_c, frame.frame_id));
    try std.testing.expectEqual(c.OT_OK, ot_scene_paint(handle, &session_c, &.{ 0, 0, 0, 255 }, 0, 0, &frame));
    try std.testing.expectEqual(calls, Probe.calls);
    // Marking dirty, then replacing, clearing, and reinstalling the provider each measure again.
    for (0..4) |step| {
        const before = Probe.calls;
        const provider: c.ot_scene_measure_callback = if (step == 2) null else &Probe.measure;
        try std.testing.expectEqual(c.OT_OK, if (step == 0) ot_scene_mark_dirty(handle, &leaf) else ot_scene_set_measure(handle, &leaf, provider));
        try std.testing.expectEqual(c.OT_OK, ot_scene_frame_cancel(handle, &session_c, frame.frame_id));
        try std.testing.expectEqual(c.OT_OK, ot_scene_paint(handle, &session_c, &.{ 0, 0, 0, 255 }, 0, 0, &frame));
        try std.testing.expectEqual(provider != null, Probe.calls > before);
        try std.testing.expectEqual(@as(f32, if (step == 2) 0 else 1), (try owner.core.sceneGetLayout(handleFromC(leaf), true)).height);
    }
    try std.testing.expectEqual(c.OT_OK, ot_scene_move_node(handle, &leaf, null, 0));
    try std.testing.expectEqual(c.OT_OK, ot_scene_destroy_node(handle, &leaf));
    try std.testing.expectEqual(@as(u32, 0), owner.core.scene_measures.count());
    var reused: c.ot_handle = undefined;
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &session_c, 1, 3, &reused));
    try std.testing.expectEqual(leaf.slot, reused.slot);
    try std.testing.expect(reused.generation != leaf.generation);
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_scene_set_measure(handle, &leaf, &Probe.measure));
    var enabled: u32 = 123;
    try std.testing.expectEqual(c.OT_OK, ot_scene_has_measure(handle, &reused, &enabled));
    try std.testing.expectEqual(@as(u32, 0), enabled);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_mark_dirty(handle, &reused));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_measure(handle, &reused, &Probe.measure));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_measure(handle, &reused, null));
    try std.testing.expectEqual(@as(u32, 0), owner.core.scene_measures.count());
}

test "Scene ABI records preserve rejected outputs and read real Session metadata" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 8 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?;
    const session = try owner.core.createSession(.{});
    try owner.core.attachSessionRenderer(session, 4, 2, .{ .remote_mode = .remote });
    var session_c = handleToC(session);
    var root: c.ot_handle = undefined;
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &session_c, 0, 1, &root));
    var box: c.ot_handle = undefined;
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &session_c, 1, 2, &box));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_style(handle, &box, 4, 0, 0, 1, 3, 1));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_style(handle, &box, 4, 1, 0, 1, 1, 1));
    // Only finite summed styles saturate at ±1e30; infinity still rejects.
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_style(handle, &box, 2, 7, 8, 1, -std.math.inf(f32), 0));
    try std.testing.expectEqual(c.OT_OK, ot_scene_move_node(handle, &box, &root, 0));
    var layout: c.ot_scene_layout = std.mem.zeroes(c.ot_scene_layout);
    layout.struct_size = @sizeOf(c.ot_scene_layout);
    layout.abi_version = c.OT_CONTEXT_ABI_VERSION;
    var frame = std.mem.zeroes(c.ot_scene_frame_request);
    frame.struct_size = @sizeOf(c.ot_scene_frame_request);
    frame.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, ot_scene_paint(handle, &session_c, &.{ 0, 0, 0, 255 }, 1, 0, &frame));
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &box, 0, &layout));
    try std.testing.expectEqual(@as(f32, 3), layout.width);
    const before_selector = layout;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_get_layout(handle, &box, c.OT_LAYOUT_CONTENT + 1, &layout));
    try std.testing.expectEqualDeep(before_selector, layout);
    try owner.core.sceneSetStyle(handleFromC(box), 4, 0, 0, 1, 0, 1);
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_cancel(handle, &session_c, frame.frame_id));
    try std.testing.expectEqual(c.OT_OK, ot_scene_paint(handle, &session_c, &.{ 0, 0, 0, 255 }, 0, 0, &frame));
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &box, 0, &layout));
    try std.testing.expectEqual(@as(f32, 1), layout.width);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &box, 1, &layout));
    try std.testing.expectEqual(@as(f32, 0), layout.width);
    try std.testing.expectEqual(@as(f64, 0), layout.screen_x);
    try std.testing.expectEqual(@as(f64, 0), layout.screen_y);
    const paint_options: c.ot_scene_paint_options = .{
        .struct_size = @sizeOf(c.ot_scene_paint_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .z_index = 0,
        .opacity = 1,
        .translate_x = 0.999999999,
        .translate_y = 0.1,
        .border_sides = 0,
        .should_fill = 1,
        .background = .{ 0, 0, 0, 0 },
        .border_color = .{ 255, 255, 255, 255 },
        .border_style = 0,
        .focusable = 0,
        .focused_border_color = .{ 0, 170, 255, 255 },
        .reserved = 0,
    };
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_paint(handle, &box, &paint_options));
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &box, 0, &layout));
    try std.testing.expectEqual(@as(f64, 0.999999999), layout.screen_x);
    try std.testing.expectEqual(@as(f64, 0.1), layout.screen_y);
    var style: c.ot_scene_style_value = .{ .struct_size = @sizeOf(c.ot_scene_style_value), .abi_version = c.OT_CONTEXT_ABI_VERSION, .unit = 99, .value = 999 };
    const style_before = style;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_get_style(handle, &box, 99, 0, 0, &style));
    try std.testing.expectEqualDeep(style_before, style);
    var cursor: c.ot_scene_cursor_state = std.mem.zeroes(c.ot_scene_cursor_state);
    cursor.struct_size = @sizeOf(c.ot_scene_cursor_state);
    cursor.abi_version = c.OT_CONTEXT_ABI_VERSION;
    const cli = try owner.core.raw().getSessionRenderer(session);
    cli.terminal.setCursorPosition(3, 2, true);
    cli.terminal.setCursorStyle(.underline, false);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_cursor_state(handle, &session_c, &cursor));
    try std.testing.expectEqual(@as(u32, 3), cursor.x);
    try std.testing.expectEqual(@as(u32, 2), cursor.y);
    try std.testing.expectEqual(@as(u32, 1), cursor.visible);
    try std.testing.expectEqual(@as(u32, 2), cursor.style);
    try std.testing.expectEqual(@as(u32, 0), cursor.blinking);
    try std.testing.expectEqual(@as(u32, 0), cursor.reserved);
    var stats: c.ot_scene_stats = std.mem.zeroes(c.ot_scene_stats);
    stats.damage_rows = 7;
    for ([_][2]u32{ .{ @sizeOf(c.ot_scene_stats) - 8, c.OT_CONTEXT_ABI_VERSION }, .{ @sizeOf(c.ot_scene_stats), c.OT_CONTEXT_ABI_VERSION - 1 } }, [_]c.ot_status{ c.OT_INVALID_ARGUMENT, c.OT_UNSUPPORTED_VERSION }) |header, status| {
        stats.struct_size = header[0];
        stats.abi_version = header[1];
        try std.testing.expectEqual(status, ot_scene_get_stats(handle, &session_c, &stats));
        try std.testing.expectEqual(@as(u32, 7), stats.damage_rows);
    }
    stats.struct_size = @sizeOf(c.ot_scene_stats);
    stats.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_stats(handle, &session_c, &stats));
    // Painted drafts publish no work; only presented scene frames do.
    try std.testing.expectEqual(@as(u64, 0), stats.work_frame_id);
    try std.testing.expectEqual(@as(u32, 0), stats.damage_rows);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_debug_flags(handle, &session_c, 4));
    try std.testing.expectEqual(c.OT_FRAME_BUSY, ot_scene_set_debug_flags(handle, &session_c, c.OT_SCENE_DEBUG_FULL_FRAME));
    try std.testing.expectEqual(c.OT_OK, ot_scene_frame_cancel(handle, &session_c, frame.frame_id));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_debug_flags(handle, &session_c, c.OT_SCENE_DEBUG_FULL_FRAME));
    try std.testing.expectEqual(c.OT_OK, ot_scene_paint(handle, &session_c, &.{ 0, 0, 0, 255 }, 0, 0, &frame));
    const unattached = try owner.core.createSession(.{});
    var unattached_c = handleToC(unattached);
    try std.testing.expectEqual(c.OT_INVALID_PHASE, ot_scene_set_debug_flags(handle, &unattached_c, 0));
    try owner.core.cancelSession(unattached);
    try std.testing.expectError(error.InvalidOptions, owner.core.sceneSetPaint(handleFromC(box), .{ .translateY = -std.math.floatMax(f64) }));
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &box, 1, &layout));
    try std.testing.expectEqual(@as(f64, 0), layout.screen_x);
    try owner.core.cancelSession(session);
    try std.testing.expectEqual(c.OT_OK, ot_scene_destroy_node(handle, &root));
    try std.testing.expectEqual(c.OT_OK, ot_scene_destroy_node(handle, &box));
    const layout_before_stale = layout;
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_scene_get_layout(handle, &box, 0, &layout));
    try std.testing.expectEqualDeep(layout_before_stale, layout);
}

test "Scene ABI paint layout preserves prepared coordinates through reparenting and translation" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 8, .render_cells_max = 12 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const core = handle.?.core;
    const session = try core.createSession(.{});
    try core.attachSessionRenderer(session, 12, 1, .{ .remote_mode = .remote });
    const root = try core.sceneCreateNode(session, 0, 1);
    const source = try core.sceneCreateNode(session, 1, 2);
    const child = try core.sceneCreateNode(session, 1, 3);
    const destination = try core.sceneCreateNode(session, 1, 4);
    for ([_]ObjectHandle{ source, child, destination }) |node| {
        try core.sceneSetStyle(node, 4, 0, 0, 1, 2, 1);
        try core.sceneSetStyle(node, 4, 1, 0, 1, 1, 1);
        try core.sceneSetStyle(node, 0, 6, 0, 0, 2, 0);
    }
    try core.sceneMoveNode(source, root, 0);
    try core.sceneMoveNode(child, source, 0);
    try core.sceneMoveNode(destination, root, 1);
    try core.sceneSetPaint(source, .{ .translateX = 1 });
    try core.sceneSetPaint(destination, .{ .translateX = 5 });
    try core.sceneSetHooks(source, 8, 1, 2, 1);
    try core.sceneSetHooks(child, 56, 1, 2, 1);
    const options: scene.FrameOptions = .{ .background = .{ 0, 0, 0, 255 }, .use_mouse = true, .excluded_hit_num = 0, .max_layout_rounds = 8, .max_host_requests = 64 };
    const request = try core.sceneFrameStep(session, null, options);
    try std.testing.expectEqual(c.OT_SCENE_FRAME_RECORD, request.kind);
    try core.sceneMoveNode(child, destination, 0);
    const child_c = handleToC(child);
    var layout = std.mem.zeroes(c.ot_scene_layout);
    layout.struct_size = @sizeOf(c.ot_scene_layout);
    layout.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &child_c, 0, &layout));
    try std.testing.expectEqual(@as(f64, 5), layout.screen_x);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &child_c, 2, &layout));
    try std.testing.expectEqual(@as(f64, 1), layout.screen_x);
    try std.testing.expectEqual(@as(f32, 2), layout.width);
    try core.sceneSetPaint(destination, .{ .translateX = 6 });
    try std.testing.expectEqual(@as(f64, 6), (try core.sceneGetLayout(child, false)).screenX);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &child_c, 2, &layout));
    try std.testing.expectEqual(@as(f64, 1), layout.screen_x);
    try core.sceneSetPaint(child, .{ .translateX = 2 });
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_layout(handle, &child_c, 2, &layout));
    try std.testing.expectEqual(@as(f64, 1), layout.screen_x);
    try core.sceneFrameCancel(session, request.frame_id);
}

test "Scene styled text ABI validates optional links and preserves rejected replacements" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?.core;
    const session = try owner.createSession(.{});
    try owner.attachSessionRenderer(session, 8, 2, .{ .remote_mode = .remote });
    const root = try owner.sceneCreateNode(session, 0, 1);
    const node = try owner.sceneCreateNode(session, 2, 2);
    const id = handleToC(node);
    var unlinked = std.mem.zeroes(c.ot_styled_text_chunk);
    unlinked.struct_size = @sizeOf(c.ot_styled_text_chunk);
    unlinked.abi_version = c.OT_CONTEXT_ABI_VERSION;
    unlinked.byte_count = 4;
    unlinked.attributes = 1;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_styled_text(handle, &id, "kept", 4, &.{unlinked}, 1, null, 0));
    var linked = std.mem.zeroes(c.ot_styled_text_chunk);
    linked.struct_size = @sizeOf(c.ot_styled_text_chunk);
    linked.abi_version = c.OT_CONTEXT_ABI_VERSION;
    linked.byte_count = 4;
    linked.flags = c.OT_SCENE_TEXT_LINK;
    linked.link_offset = 1;
    linked.link_byte_count = 3;
    var urls = [_]u8{ '_', 'a', 0xc3, 0xa9 };
    const text = (try owner.raw().getRenderable(node)).scene_node.?.text.?;
    const kept = text.buffer.run_styles.keys()[0];
    const epoch = text.buffer.getContentEpoch();
    for (0..13) |field| {
        var invalid = linked;
        var expected: c.ot_status = c.OT_INVALID_ARGUMENT;
        switch (field) {
            0 => invalid.struct_size -= 1,
            1 => {
                invalid.abi_version += 1;
                expected = c.OT_UNSUPPORTED_VERSION;
            },
            2 => invalid.flags |= 8,
            3 => invalid.reserved = 1,
            4 => invalid.byte_count = 0,
            5 => invalid.byte_count = 5,
            6 => invalid.attributes = 256,
            7 => invalid.link_offset = std.math.maxInt(u32),
            8 => invalid.link_byte_count = std.math.maxInt(u32),
            9 => invalid.link_offset = urls.len + 1,
            10 => invalid.link_byte_count += 1,
            11 => invalid.flags = 0,
            12 => {
                invalid.flags |= c.OT_SCENE_TEXT_FOREGROUND;
                invalid.foreground[0] = 256;
            },
            else => unreachable,
        }
        try std.testing.expectEqual(expected, ot_scene_set_styled_text(handle, &id, "next", 4, &.{invalid}, 1, &urls, urls.len));
        try std.testing.expectEqualDeep(&[_]@TypeOf(kept){kept}, text.buffer.run_styles.keys());
        try std.testing.expectEqual(epoch, text.buffer.getContentEpoch());
        try std.testing.expectEqual(@as(u64, 0), owner.links.getTotalSlots());
    }
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_styled_text(handle, &id, null, 4, &.{linked}, 1, &urls, urls.len));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_styled_text(handle, &id, "next", 4, null, 1, &urls, urls.len));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_styled_text(handle, &id, "next", 4, &.{linked}, 5, &urls, urls.len));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_styled_text(handle, &id, "next", 4, &.{linked}, 1, null, urls.len));
    linked.byte_count = 2;
    var invalid_tail = linked;
    invalid_tail.byte_count = 1;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_styled_text(handle, &id, "next", 4, &.{ linked, invalid_tail }, 2, &urls, urls.len));
    invalid_tail.byte_count = 3;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_styled_text(handle, &id, "next", 4, &.{ linked, invalid_tail }, 2, &urls, urls.len));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_styled_text(handle, &id, "a\xc3\xa9b", 4, &.{ linked, linked }, 2, &urls, urls.len));
    try std.testing.expectEqual(@as(u64, 0), owner.links.getTotalSlots());
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_styled_text(handle, &id, "next", 4, &.{ linked, linked }, 2, &urls, urls.len));
    @memset(&urls, '!');
    try owner.sceneMoveNode(node, root, 0);
    const frame = try owner.scenePaint(session, .{ 0, 0, 0, 255 }, false, 0);
    const target = (try owner.raw().getSessionRenderer(session)).getNextBuffer();
    const link_id = @import("ansi.zig").TextAttributes.getLinkId(target.get(0, 0).?.attributes);
    try std.testing.expectEqualStrings("a\xc3\xa9", try owner.links.get(link_id));
    try std.testing.expectEqual(link_id, @import("ansi.zig").TextAttributes.getLinkId(target.get(3, 0).?.attributes));
    try std.testing.expectEqual(@as(u32, 2), try owner.links.getRefcount(link_id));
    // A URL with a control character keeps the chunk's text and style but makes no link.
    unlinked.flags = c.OT_SCENE_TEXT_FOREGROUND | c.OT_SCENE_TEXT_LINK;
    unlinked.foreground = .{ 255, 0, 0, 255 };
    unlinked.link_byte_count = 4;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_styled_text(handle, &id, "bare", 4, &.{unlinked}, 1, "a\x1b]8", 4));
    try owner.sceneFrameCancel(session, frame.frame_id);
    const unlinked_frame = try owner.scenePaint(session, .{ 0, 0, 0, 255 }, false, 0);
    try std.testing.expectEqual(@as(u32, 0), @import("ansi.zig").TextAttributes.getLinkId(target.get(0, 0).?.attributes));
    try std.testing.expectEqual(@as(u32, 'b'), target.get(0, 0).?.char);
    try std.testing.expectEqualDeep(unlinked.foreground, target.get(0, 0).?.fg);
    try std.testing.expectEqual(@as(u64, 0), owner.links.getLiveSlotCount());
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_styled_text(handle, &id, null, 0, null, 0, null, 0));
    try owner.sceneFrameCancel(session, unlinked_frame.frame_id);
    _ = try owner.scenePaint(session, .{ 0, 0, 0, 255 }, false, 0);
    try std.testing.expectEqual(@as(u64, 0), owner.links.getLiveSlotCount());
}

test "Scene text selection ABI validates records pointers and readonly outputs" {
    try std.testing.expectEqual(@as(usize, 56), @sizeOf(c.ot_scene_text_selection_options));
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 32 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?.core;
    const session = try owner.createSession(.{});
    try owner.attachSessionRenderer(session, 8, 4, .{ .remote_mode = .remote });
    const root = handleToC(try owner.sceneCreateNode(session, 0, 1));
    const node = handleToC(try owner.sceneCreateNode(session, 2, 2));
    try owner.sceneSetText(handleFromC(node), "one two\r\nlast");
    var options = std.mem.zeroes(c.ot_scene_text_selection_options);
    options.struct_size = @sizeOf(c.ot_scene_text_selection_options);
    options.abi_version = c.OT_CONTEXT_ABI_VERSION;
    options.operation = c.OT_SCENE_TEXT_SELECTION_SET;
    options.behavior = c.OT_SCENE_TEXT_SELECTION_WORD;
    var changed: u32 = 999;
    var packed_selection: u64 = 999;
    var count: u32 = 999;
    var bytes: [16]u8 = @splat('!');
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_text_selection(handle, &node, &options, &changed));
    try std.testing.expectEqual(@as(u32, 1), changed);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_text_selection(handle, &node, &packed_selection));
    try std.testing.expectEqual(@as(u64, 3), packed_selection);
    for (0..6) |case| {
        var invalid = options;
        switch (case) {
            0 => invalid.operation = c.OT_SCENE_TEXT_SELECTION_COLORS + 1,
            1 => invalid.behavior = 3,
            2 => invalid.flags = 4,
            3 => invalid.background[0] = 1,
            4 => invalid.foreground[0] = 1,
            5 => {
                invalid.flags = c.OT_SCENE_TEXT_SELECTION_FOREGROUND;
                invalid.foreground[0] = 256;
            },
            else => unreachable,
        }
        changed = 999;
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_text_selection(handle, &node, &invalid, &changed));
        try std.testing.expectEqual(@as(u32, 999), changed);
        try std.testing.expectEqual(c.OT_OK, ot_scene_get_text_selection(handle, &node, &packed_selection));
        try std.testing.expectEqual(@as(u64, 3), packed_selection);
    }
    // The Context's default selection colors keep the last valid pair.
    try std.testing.expectEqual(c.OT_OK, ot_context_set_selection_colors(handle, null, &options.foreground));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_context_set_selection_colors(handle, &.{ 256, 0, 0, 0 }, null));
    try std.testing.expectEqualDeep(@TypeOf(owner.selection_default){ .fgColor = options.foreground }, owner.selection_default);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_get_selected_text(handle, &node, null, 1, &count));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_get_selected_text(handle, &node, &bytes, 2, &count));
    try std.testing.expectEqual(@as(u32, 999), count);
    try std.testing.expectEqualStrings("!!!!!!!!!!!!!!!!", &bytes);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_selected_text(handle, &node, null, 0, &count));
    try std.testing.expectEqual(@as(u32, 3), count);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_selected_text(handle, &node, &bytes, count, &count));
    try std.testing.expectEqual(@as(u32, 3), count);
    try std.testing.expectEqualStrings("one!!!!!!!!!!!!!", &bytes);
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_text_selection(handle, &root, &options, &changed));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_get_text_selection(handle, &root, &packed_selection));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_get_selected_text(handle, &root, &bytes, bytes.len, &count));
    try owner.cancelSession(session);
    try std.testing.expectEqual(c.OT_SESSION_CLOSED, ot_scene_set_text_selection(handle, &node, &options, &changed));
    options.operation = c.OT_SCENE_TEXT_SELECTION_RESET;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_text_selection(handle, &node, &options, &changed));
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_text_selection(handle, &node, &packed_selection));
    try std.testing.expectEqual(std.math.maxInt(u64), packed_selection);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_selected_text(handle, &node, null, 0, &count));
    try std.testing.expectEqual(@as(u32, 0), count);
}

test "Scene text ABI validates options and copies bounded text queries" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 4, .render_cells_max = 32 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?;
    const session = try owner.core.createSession(.{});
    try owner.core.attachSessionRenderer(session, 8, 4, .{ .remote_mode = .remote });
    const id = handleToC(session);
    var root: c.ot_handle = undefined;
    var text: c.ot_handle = undefined;
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &id, c.OT_SCENE_ROOT, 1, &root));
    try std.testing.expectEqual(c.OT_OK, ot_scene_create_node(handle, &id, c.OT_SCENE_TEXT, 2, &text));
    var text_options: c.ot_scene_text_options = .{
        .struct_size = @sizeOf(c.ot_scene_text_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .foreground = .{ 200, 100, 50, 255 },
        .background = .{ 10, 20, 30, 255 },
        .attributes = 1,
        .wrap_mode = c.OT_SCENE_WRAP_WORD,
        .truncate = 0,
        .first_line_offset = 0,
        .scroll_x = 0,
        .scroll_y = 0,
        .tab_indicator = 0,
        .tab_color_set = 0,
        .tab_color = .{ 0, 0, 0, 0 },
        .text_align = c.OT_SCENE_ALIGN_LEFT,
    };
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_text_options(handle, &text, &text_options));
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_text(handle, &text, "one two\r\nlast", 13));
    try std.testing.expectEqual(c.OT_OK, ot_scene_move_node(handle, &text, &root, 0));
    var frame = std.mem.zeroes(c.ot_scene_frame_request);
    frame.struct_size = @sizeOf(c.ot_scene_frame_request);
    frame.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, ot_scene_paint(handle, &id, &.{ 0, 0, 0, 255 }, 0, 0, &frame));
    var info = std.mem.zeroes(c.ot_scene_text_info);
    info.struct_size = @sizeOf(c.ot_scene_text_info);
    info.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_text_info(handle, &text, &info));
    try std.testing.expectEqual(@as(u32, 12), info.byte_count);
    try std.testing.expectEqual(@as(u32, 11), info.text_length);
    try std.testing.expectEqual(@as(u32, 2), info.virtual_line_count);
    try std.testing.expectEqual(@as(u32, 7), info.width_cols_max);
    var bytes: [16]u8 = @splat('!');
    var count: u32 = 999;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_get_text(handle, &text, &bytes, 1, &count));
    try std.testing.expectEqual(@as(u32, 999), count);
    try std.testing.expectEqualStrings("!!!!!!!!!!!!!!!!", &bytes);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_text(handle, &text, null, 0, &count));
    try std.testing.expectEqual(@as(u32, 12), count);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_text(handle, &text, &bytes, count, &count));
    try std.testing.expectEqualStrings("one two\nlast", bytes[0..count]);
    var lines: [2]c.ot_scene_text_line = @splat(.{ .start_cols = 999, .width_cols = 999, .source_line = 999, .wrap_index = 999 });
    // A window copies [first_line, first_line + capacity) clipped to the count; other lines stay untouched.
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_text_lines(handle, &text, 2, &lines, 2, &count));
    try std.testing.expectEqual(@as(u32, 2), count);
    try std.testing.expectEqual(@as(u32, 999), lines[0].start_cols);
    try std.testing.expectEqual(c.OT_OK, ot_scene_get_text_lines(handle, &text, 1, &lines, 2, &count));
    try std.testing.expectEqual(@as(u32, 4), lines[0].width_cols);
    try std.testing.expectEqual(@as(u32, 1), lines[0].source_line);
    try std.testing.expectEqual(@as(u32, 999), lines[1].start_cols);
    text_options.scroll_x = 0.5;
    try std.testing.expectEqual(c.OT_OK, ot_scene_set_text_options(handle, &text, &text_options));
    for ([_]f64{ -0.5, std.math.inf(f64), std.math.nan(f64), 2147483648 }) |invalid| {
        text_options.scroll_x = invalid;
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_text_options(handle, &text, &text_options));
    }
    text_options.scroll_x = 0.5;
    text_options.wrap_mode = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_text_options(handle, &text, &text_options));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_text(handle, &text, null, 1));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_scene_set_text(handle, &text, "\xff", 1));
    try std.testing.expectEqual(c.OT_WRONG_KIND, ot_scene_set_text(handle, &root, "no", 2));
}

test "Context ABI Session write limit matches ordinary atomic admission" {
    const context: ?*ContextHandle = try createTestContext(.{ .object_capacity = 2, .render_cells_max = 1 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(context)) catch unreachable;
    const cases = [_]@import("session.zig").Options{
        .{ .chunk_size = 4, .chunk_count = 4, .span_capacity = 2 },
        .{ .chunk_size = 4, .chunk_count = 2, .span_capacity = 4 },
        .{ .chunk_size = 4, .chunk_count = 5, .span_capacity = 4, .control_capacity = 5 },
        .{ .chunk_size = 4, .chunk_count = 4, .span_capacity = 5, .control_capacity = 5 },
    };
    for (cases) |config| {
        const id = handleToC(try context.?.core.createSession(config));
        defer std.testing.expectEqual(c.OT_OK, ot_session_destroy(context, &id)) catch unreachable;
        var limit: u64 = 99;
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_get_write_limit(null, &id, &limit));
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_get_write_limit(context, null, &limit));
        try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_get_write_limit(context, &id, null));
        var invalid = id;
        invalid.context_id += 1;
        try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_session_get_write_limit(context, &invalid, &limit));
        invalid = id;
        invalid.generation += 1;
        try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_session_get_write_limit(context, &invalid, &limit));
        try std.testing.expectEqual(99, limit);
        try std.testing.expectEqual(c.OT_OK, ot_session_get_write_limit(context, &id, &limit));
        try std.testing.expectEqual(8, limit);
        try std.testing.expectEqual(c.OT_OUTPUT_BACKPRESSURE, ot_session_write(context, &id, "rejected!", 9));
        try std.testing.expectEqual(c.OT_OK, ot_session_write(context, &id, "accepted", 8));
        try std.testing.expectEqual(c.OT_OUTPUT_BACKPRESSURE, ot_session_write(context, &id, "x", 1));
        var bytes: [4]u8 = undefined;
        for ([_][]const u8{ "acce", "pted" }) |expected| {
            var ticket = std.mem.zeroes(c.ot_output_ticket);
            try std.testing.expectEqual(c.OT_OK, ot_session_read_output(context, &id, &bytes, bytes.len, &ticket));
            try std.testing.expectEqualSlices(u8, expected, &bytes);
            try std.testing.expectEqual(c.OT_OK, ot_session_get_write_limit(context, &id, &limit));
            try std.testing.expectEqual(8, limit);
            try std.testing.expectEqual(c.OT_OK, ot_session_complete_output(context, &id, &ticket, 1));
        }
        try std.testing.expectEqual(c.OT_OK, ot_session_get_write_limit(context, &id, &limit));
        try std.testing.expectEqual(8, limit);
        try std.testing.expectEqual(c.OT_OUTPUT_BACKPRESSURE, ot_session_write(context, &id, "rejected!", 9));
    }
}

test "Context ABI Session leases preserve rejected outputs and map storage limits" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 3, .render_cells_max = 4 });
    const owner = handle.?;
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(owner)) catch unreachable;
    const session = try owner.core.createSession(.{ .chunk_size = 64 });
    try owner.core.attachSessionRenderer(session, 1, 1, .{ .remote_mode = .remote });
    const id = handleToC(session);
    var out = std.mem.zeroes(c.ot_buffer_lease_snapshot);
    out.struct_size = @sizeOf(c.ot_buffer_lease_snapshot);
    out.abi_version = c.OT_CONTEXT_ABI_VERSION;
    out.char_ptr = std.math.maxInt(u64);
    const before = out;
    owner.core.mutating = true;
    const busy = ot_session_acquire_buffer_lease(owner, &id, c.OT_SESSION_BUFFER_NEXT, &out);
    owner.core.mutating = false;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, busy);
    try std.testing.expectEqualDeep(before, out);
    owner.core.lease_count_max = 0;
    try std.testing.expectEqual(c.OT_LEASE_LIMIT, ot_session_acquire_buffer_lease(owner, &id, c.OT_SESSION_BUFFER_NEXT, &out));
    try std.testing.expectEqualDeep(before, out);
    owner.core.lease_count_max = 2;
    owner.core.lease_bytes_max = 0;
    try std.testing.expectEqual(c.OT_LEASE_BYTES_LIMIT, ot_session_acquire_buffer_lease(owner, &id, c.OT_SESSION_BUFFER_NEXT, &out));
    try std.testing.expectEqualDeep(before, out);
    try std.testing.expectEqual(0, owner.core.lease_count);
    try std.testing.expectEqual(1, owner.core.objects.live_count);
    owner.core.lease_bytes_max = @import("buffer.zig").BufferLease.bytes_max_default;
    try std.testing.expectEqual(c.OT_OK, ot_session_acquire_buffer_lease(owner, &id, c.OT_SESSION_BUFFER_NEXT, &out));
    defer std.testing.expectEqual(c.OT_OK, ot_buffer_lease_release(owner, &out.lease)) catch unreachable;
    var count: u32 = 999;
    try std.testing.expectEqual(c.OT_OK, ot_buffer_lease_get_real_char_size(owner, &out.lease, 1, &count));
    try std.testing.expectEqual(@as(u32, 2), count);
    var bytes: [2]u8 = @splat('!');
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_lease_write_resolved_chars(owner, &out.lease, &bytes, 1, 1, null, 0, &count));
    try std.testing.expectEqual(@as(u32, 2), count);
    var lengths: [1]u8 = @splat(255);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_lease_write_resolved_chars(owner, &out.lease, &bytes, 2, 1, null, 1, &count));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_lease_write_resolved_chars(owner, &out.lease, &bytes, 2, 1, &lengths, 0, &count));
    try std.testing.expectEqual(c.OT_OK, ot_buffer_lease_write_resolved_chars(owner, &out.lease, &bytes, 2, 1, &lengths, 1, &count));
    try std.testing.expectEqualSlices(u8, &.{1}, &lengths);
    try std.testing.expectEqualStrings(" \n", &bytes);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_lease_get_real_char_size(owner, &out.lease, 2, &count));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_buffer_lease_write_resolved_chars(owner, &out.lease, null, 1, 0, null, 0, &count));
    try owner.core.resizeSessionRenderer(session, 2, 1);
    try std.testing.expectEqual(c.OT_STALE_LEASE, ot_buffer_lease_validate(owner, &out.lease));
    try std.testing.expectEqual(c.OT_STALE_LEASE, ot_buffer_lease_get_real_char_size(owner, &out.lease, 0, &count));
    try std.testing.expectEqual(c.OT_STALE_LEASE, ot_buffer_lease_write_resolved_chars(owner, &out.lease, &bytes, 2, 0, &lengths, 1, &count));
    try std.testing.expectEqual(@as(u32, 2), count);
    try std.testing.expectEqual(c.OT_STALE_LEASE, owner.last_error);
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_context_destroy(owner));
}

test "Context ABI rejects invalid arguments before writing outputs" {
    const valid: c.ot_context_options = .{
        .struct_size = @sizeOf(c.ot_context_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .flags = 0,
        .object_capacity = 1,
        .render_cells_max = 1,
        .reserved = .{ 0, 0, 0 },
    };
    var options: [8]c.ot_context_options = @splat(valid);
    options[0].struct_size += 1;
    options[1].abi_version += 1;
    options[2].flags = 1;
    options[3].object_capacity = 0;
    options[4].render_cells_max = 0;
    for (0..3) |index| options[5 + index].reserved[index] = 1;
    for (options, 0..) |invalid, index| {
        var out: ?*ContextHandle = @ptrFromInt(@alignOf(ContextHandle));
        const expected = if (index == 1) c.OT_UNSUPPORTED_VERSION else c.OT_INVALID_ARGUMENT;
        try std.testing.expectEqual(expected, ot_context_create(&invalid, &out));
        try std.testing.expect(out == null);
    }
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_context_create(&valid, null));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_context_destroy(null));

    const handle = try createTestContext(.{ .object_capacity = 1, .render_cells_max = 1 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    handle.core.logger.warn("kept", .{});
    const error_valid: c.ot_context_error = .{ .struct_size = @sizeOf(c.ot_context_error), .abi_version = c.OT_CONTEXT_ABI_VERSION, .status = 77, .reserved = 77 };
    const drain_valid: c.ot_diagnostic_drain = .{ .struct_size = @sizeOf(c.ot_diagnostic_drain), .abi_version = c.OT_CONTEXT_ABI_VERSION, .count = 77, .remaining = 77, .dropped = 77 };
    var record: c.ot_diagnostic = std.mem.zeroes(c.ot_diagnostic);
    record.reserved = 77;
    const Case = struct {
        status: c.ot_status,
        context: ?*ContextHandle,
        other_thread: bool = false,
        error_size: u32 = 0,
        error_version: u32 = 0,
        drain_size: u32 = 0,
        drain_version: u32 = 0,
        out: bool = true,
    };
    const cases = [_]Case{
        .{ .status = c.OT_INVALID_ARGUMENT, .context = null },
        .{ .status = c.OT_WRONG_THREAD, .context = handle, .other_thread = true },
        .{ .status = c.OT_INVALID_ARGUMENT, .context = handle, .out = false },
        .{ .status = c.OT_INVALID_ARGUMENT, .context = handle, .error_size = 1, .drain_size = 1 },
        .{ .status = c.OT_UNSUPPORTED_VERSION, .context = handle, .error_version = 1, .drain_version = 1 },
    };
    for (cases) |case| {
        var details = error_valid;
        details.struct_size += case.error_size;
        details.abi_version += case.error_version;
        var drain = drain_valid;
        drain.struct_size += case.drain_size;
        drain.abi_version += case.drain_version;
        var count: u32 = 77;
        if (case.other_thread) handle.owner_thread += 1;
        defer if (case.other_thread) {
            handle.owner_thread -= 1;
        };
        try std.testing.expectEqual(case.status, ot_context_get_last_error(case.context, if (case.out) &details else null));
        try std.testing.expectEqual(case.status, ot_context_drain_diagnostics(case.context, @ptrCast(&record), 1, if (case.out) &drain else null));
        if (case.error_size == 0 and case.error_version == 0) {
            try std.testing.expectEqual(case.status, ot_context_get_link_url(case.context, 1, null, 0, if (case.out) &count else null));
        }
        try std.testing.expectEqual(@as(c.ot_status, 77), details.status);
        try std.testing.expectEqual(@as(u64, 77), drain.dropped);
        try std.testing.expectEqual(@as(u32, 77), record.reserved);
        try std.testing.expectEqual(@as(u32, 77), count);
    }
    var drain = drain_valid;
    handle.core.closing = true;
    const closing_status = ot_context_drain_diagnostics(handle, @ptrCast(&record), 1, &drain);
    handle.core.closing = false;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, closing_status);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_context_drain_diagnostics(handle, null, 1, &drain));
    try std.testing.expectEqual(@as(u64, 77), drain.dropped);
    try std.testing.expectEqual(@as(u32, 77), record.reserved);
    try std.testing.expectEqual(c.OT_OK, ot_context_drain_diagnostics(handle, @ptrCast(&record), 1, &drain));
    try std.testing.expectEqualStrings("kept", record.message[0..record.message_len]);
}

test "Context ABI creation clears failed Yoga output and retries without retaining backing storage" {
    const yoga = @import("yoga.zig");
    const options: c.ot_context_options = .{
        .struct_size = @sizeOf(c.ot_context_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .flags = 0,
        .object_capacity = 1,
        .render_cells_max = 2,
        .reserved = .{ 0, 0, 0 },
    };
    var backing = std.testing.FailingAllocator.init(std.testing.allocator, .{});
    var handle: ?*ContextHandle = @ptrFromInt(@alignOf(ContextHandle));
    yoga.testFailAfter(0);
    defer yoga.testFailAfter(-1);
    try std.testing.expectEqual(c.OT_OUT_OF_MEMORY, createContext(&options, &handle, backing.allocator()));
    try std.testing.expect(handle == null);
    try std.testing.expect(backing.allocated_bytes > 0);
    try std.testing.expectEqual(backing.allocated_bytes, backing.freed_bytes);

    yoga.testFailAfter(-1);
    try std.testing.expectEqual(c.OT_OK, createContext(&options, &handle, backing.allocator()));
    try std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle));
    try std.testing.expectEqual(backing.allocated_bytes, backing.freed_bytes);
}

test "Context ABI uses libc in release builds and DebugAllocator in tests and Debug builds" {
    const gpa = std.testing.allocator;
    try std.testing.expectEqual(std.heap.c_allocator.vtable, contextAllocator(gpa, .fast, false, false).vtable);
    try std.testing.expectEqual(gpa.vtable, contextAllocator(gpa, .fast, true, false).vtable);
    try std.testing.expectEqual(gpa.vtable, contextAllocator(gpa, .debug, false, false).vtable);
}

test "Context ABI creation releases backing storage at every allocation failure" {
    const options: c.ot_context_options = .{
        .struct_size = @sizeOf(c.ot_context_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .flags = 0,
        .object_capacity = 1,
        .render_cells_max = 2,
        .reserved = .{ 0, 0, 0 },
    };
    var baseline = std.testing.FailingAllocator.init(std.testing.allocator, .{});
    var handle: ?*ContextHandle = null;
    try std.testing.expectEqual(c.OT_OK, createContext(&options, &handle, baseline.allocator()));
    try std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle));
    try std.testing.expect(baseline.allocations > 0);
    try std.testing.expectEqual(baseline.allocated_bytes, baseline.freed_bytes);

    for (0..baseline.allocations) |fail_index| {
        var failing = std.testing.FailingAllocator.init(std.testing.allocator, .{ .fail_index = fail_index });
        handle = @ptrFromInt(@alignOf(ContextHandle));
        const status = createContext(&options, &handle, failing.allocator());
        defer if (status == c.OT_OK) std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
        try std.testing.expectEqual(c.OT_OUT_OF_MEMORY, status);
        try std.testing.expect(handle == null);
        try std.testing.expect(failing.has_induced_failure);
        try std.testing.expectEqual(failing.allocated_bytes, failing.freed_bytes);
    }
}

test "Context ABI preserves its allocator and I/O through busy destruction and peer teardown" {
    const options: c.ot_context_options = .{
        .struct_size = @sizeOf(c.ot_context_options),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .flags = 0,
        .object_capacity = 1,
        .render_cells_max = 2,
        .reserved = .{ 0, 0, 0 },
    };
    var backing = std.testing.FailingAllocator.init(std.testing.allocator, .{});
    var peer_backing = std.testing.FailingAllocator.init(std.testing.allocator, .{});
    var handle: ?*ContextHandle = null;
    var peer: ?*ContextHandle = null;
    try std.testing.expectEqual(c.OT_OK, createContext(&options, &handle, backing.allocator()));
    defer if (handle != null) std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    try std.testing.expectEqual(c.OT_OK, createContext(&options, &peer, peer_backing.allocator()));
    defer if (peer != null) std.testing.expectEqual(c.OT_OK, ot_context_destroy(peer)) catch unreachable;
    const peer_link = try peer.?.core.links.acquire("https://peer.invalid");
    const owner = handle.?;
    const session = try owner.core.createSession(.{ .chunk_size = 4096 });
    try owner.core.attachSessionRenderer(session, 2, 1, .{ .remote_mode = .remote });
    try std.testing.expectEqual(.pending, try owner.core.renderSession(session, true));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_context_destroy(owner));
    var details: c.ot_context_error = .{
        .struct_size = @sizeOf(c.ot_context_error),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .status = c.OT_OK,
        .reserved = 0,
    };
    try std.testing.expectEqual(c.OT_OK, ot_context_get_last_error(owner, &details));
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, details.status);
    const before = backing.allocated_bytes;
    const link = try owner.core.links.acquire("https://after-busy.invalid");
    try std.testing.expect(backing.allocated_bytes > before);
    try std.testing.expectEqualStrings("https://after-busy.invalid", try owner.core.links.get(link));
    var bytes: [4096]u8 = undefined;
    while (try owner.core.readOutput(session, &bytes)) |ticket| try owner.core.completeOutput(session, ticket, .written);
    try std.testing.expectEqual(.pending, try owner.core.renderSession(session, true));
    while (try owner.core.readOutput(session, &bytes)) |ticket| try owner.core.completeOutput(session, ticket, .written);
    try std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle));
    handle = null;
    try std.testing.expectEqual(backing.allocated_bytes, backing.freed_bytes);

    try std.testing.expectEqualStrings("https://peer.invalid", try peer.?.core.links.get(peer_link));
    const next = try peer.?.core.links.acquire("https://survivor.invalid");
    try std.testing.expectEqualStrings("https://survivor.invalid", try peer.?.core.links.get(next));
    try std.testing.expect(peer_backing.allocated_bytes > peer_backing.freed_bytes);
    try std.testing.expectEqual(c.OT_OK, ot_context_destroy(peer));
    peer = null;
    try std.testing.expectEqual(peer_backing.allocated_bytes, peer_backing.freed_bytes);
}

test "Context ABI diagnostics copy bounded records and preserve failed drains" {
    const first: ?*ContextHandle = try createTestContext(.{ .object_capacity = 1, .render_cells_max = 1 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(first)) catch unreachable;
    var second: ?*ContextHandle = try createTestContext(.{ .object_capacity = 1, .render_cells_max = 1 });
    defer if (second != null) std.testing.expectEqual(c.OT_OK, ot_context_destroy(second)) catch unreachable;
    const owner = first.?;
    second.?.core.logger.info("peer", .{});
    owner.core.logger.warn("{s}", .{utils.repeat(u8, "x", c.OT_DIAGNOSTIC_MESSAGE_BYTES + 1)});
    for (0..64) |index| owner.core.logger.info("{}", .{index});

    var out: c.ot_diagnostic_drain = .{
        .struct_size = @sizeOf(c.ot_diagnostic_drain),
        .abi_version = c.OT_CONTEXT_ABI_VERSION,
        .count = 0,
        .remaining = 0,
        .dropped = 0,
    };
    try std.testing.expectEqual(c.OT_OK, ot_context_drain_diagnostics(first, null, 0, &out));
    try std.testing.expectEqual(64, out.remaining);
    try std.testing.expectEqual(1, out.dropped);
    const before = out;
    var record: c.ot_diagnostic = std.mem.zeroes(c.ot_diagnostic);
    record.reserved = 99;
    owner.core.mutating = true;
    const busy_status = ot_context_drain_diagnostics(first, @ptrCast(&record), 1, &out);
    owner.core.mutating = false;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, busy_status);
    try std.testing.expectEqualDeep(before, out);
    try std.testing.expectEqual(99, record.reserved);
    try std.testing.expectEqual(c.OT_OK, ot_context_drain_diagnostics(first, @ptrCast(&record), 1, &out));
    try std.testing.expectEqual(1, out.count);
    try std.testing.expectEqual(63, out.remaining);
    try std.testing.expectEqual(1, out.dropped);
    try std.testing.expectEqual(1, record.level);
    try std.testing.expectEqual(c.OT_DIAGNOSTIC_MESSAGE_BYTES, record.message_len);
    try std.testing.expectEqual(c.OT_DIAGNOSTIC_TRUNCATED, record.flags);
    try std.testing.expectEqual(0, record.reserved);
    try std.testing.expectEqualSlices(u8, utils.repeat(u8, "x", c.OT_DIAGNOSTIC_MESSAGE_BYTES), &record.message);

    try std.testing.expectEqual(c.OT_OK, ot_context_drain_diagnostics(second, @ptrCast(&record), 1, &out));
    try std.testing.expectEqual(c.OT_OK, ot_context_destroy(second));
    second = null;
    try std.testing.expectEqual(0, out.remaining);
    try std.testing.expectEqual(0, out.dropped);
    try std.testing.expectEqualSlices(u8, "peer", record.message[0..record.message_len]);
    try std.testing.expectEqual(0, record.flags);
    for (record.message[record.message_len..]) |byte| try std.testing.expectEqual(0, byte);

    try std.testing.expectEqual(c.OT_OK, ot_context_drain_diagnostics(first, @ptrCast(&record), 1, &out));
    try std.testing.expectEqualSlices(u8, "0", record.message[0..record.message_len]);
    try std.testing.expectEqual(62, out.remaining);

    // One small caller buffer drains the rest in order; slots past count stay untouched.
    var batch: [5]c.ot_diagnostic = @splat(std.mem.zeroes(c.ot_diagnostic));
    var next: usize = 1;
    while (out.remaining != 0) {
        batch[batch.len - 1].reserved = 99;
        try std.testing.expectEqual(c.OT_OK, ot_context_drain_diagnostics(first, &batch, batch.len, &out));
        try std.testing.expectEqual(out.count == batch.len, batch[batch.len - 1].reserved == 0);
        for (batch[0..out.count]) |copied| {
            var expected: [2]u8 = undefined;
            try std.testing.expectEqualStrings(try std.fmt.bufPrint(&expected, "{}", .{next}), copied.message[0..copied.message_len]);
            next += 1;
        }
    }
    try std.testing.expectEqual(63, next);
}

test "Context error mapping gives every Context error a specific status" {
    const handle = try createTestContext(.{ .object_capacity = 1, .render_cells_max = 1 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    // These report a broken native invariant rather than a caller error.
    const internal = [_]anyerror{ error.ContextLimit, error.YogaException, error.YogaPoisoned };
    inline for (@typeInfo(@import("context.zig").Error).error_set.error_names.?) |name| {
        const err = @field(anyerror, name);
        const status = sessionError(handle, err);
        try std.testing.expectEqual(status, handle.last_error);
        try std.testing.expectEqual(std.mem.findScalar(anyerror, &internal, err) != null, status == c.OT_INTERNAL_ERROR);
    }
}

test "Context typed destroy exports reject other kinds and destroy their own once" {
    const handle = try createTestContext(.{ .object_capacity = 64, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const core = handle.core;
    const edit = try core.createEditBuffer(.unicode);
    const text = try core.createTextBuffer(.unicode);
    const style = handleToC(try core.createSyntaxStyle());
    const buffer = handleToC(try core.createBuffer(1, 1, .{}));
    // Views come before the buffers they borrow. style and buffer stay alive as wrong kinds.
    const cases = .{
        .{ &ot_editor_view_destroy, try core.createEditorView(edit, 2, 1) },
        .{ &ot_edit_buffer_destroy, edit },
        .{ &text_transport.ot_text_buffer_view_destroy, try core.createTextBufferView(text) },
        .{ &text_transport.ot_text_buffer_destroy, text },
        .{ &ot_syntax_style_destroy, try core.createSyntaxStyle() },
        .{ &ot_image_destroy, try core.createImagePixels(&.{ 1, 2, 3, 4 }, 1, 1, .{ .stride = 4 }) },
        .{ &ot_buffer_destroy, try core.createBuffer(1, 1, .{}) },
        .{ &ot_session_destroy, try core.createSession(.{}) },
        .{ &unicode_transport.ot_unicode_destroy, try core.createUnicode("a", .unicode) },
        .{ &terminal_transport.ot_embedded_terminal_destroy, try core.createEmbeddedTerminal(2, 1, 0) },
        .{ &audio_transport.ot_audio_destroy, try core.createAudioEngine(null) },
    };
    const expected = [_]c.ot_status{ c.OT_CONTEXT_BUSY, c.OT_INVALID_ARGUMENT, c.OT_WRONG_KIND, c.OT_WRONG_CONTEXT, c.OT_OK, c.OT_STALE_HANDLE };
    inline for (cases) |case| {
        const destroy, const object = case;
        const target = handleToC(object);
        var foreign = target;
        foreign.context_id += 1;
        const wrong = if (destroy == &ot_buffer_destroy) &style else &buffer;
        for ([_]?*const c.ot_handle{ &target, null, wrong, &foreign, &target, &target }, expected, 0..) |input, status, step| {
            core.mutating = step == 0;
            defer core.mutating = false;
            try std.testing.expectEqual(status, destroy(handle, input));
        }
    }
}

test "Session native output ABI validates admission before writing and rejects callback reentry" {
    const handle = try createTestContext(.{ .object_capacity = 2, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const native_id = try handle.core.createSession(.{ .chunk_size = 4, .chunk_count = 2, .span_capacity = 2 });
    defer handle.core.cancelSession(native_id) catch unreachable;
    const id = handleToC(native_id);
    const Writer = struct {
        owner: *ContextHandle,
        calls: u32 = 0,
        result: i64 = 2,
        fn write(data: ?*anyopaque, bytes: [*c]const u8, len: u32) callconv(.c) i64 {
            const self: *@This() = @ptrCast(@alignCast(data.?));
            self.calls += 1;
            std.testing.expectEqual(c.OT_CONTEXT_BUSY, ot_context_destroy(self.owner)) catch unreachable;
            std.testing.expectEqualSlices(u8, "safe"[if (self.calls == 1) @as(usize, 0) else 2..], bytes[0..len]) catch unreachable;
            return self.result;
        }
    };
    var writer: Writer = .{ .owner = handle };
    var written: u32 = 99;
    try handle.core.writeSession(native_id, "safe");
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_drain_output(handle, &id, 4, &written, &writer, null));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_drain_output(handle, &id, 0, &written, &writer, Writer.write));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_drain_stdout(handle, &id, 3, &written));
    var foreign = id;
    foreign.context_id += 1;
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_session_drain_output(handle, &foreign, 4, &written, &writer, Writer.write));
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_session_drain_stdout(handle, &foreign, 4, &written));
    handle.owner_thread += 1;
    const wrong_thread = ot_session_drain_stdout(handle, &id, 4, &written);
    handle.owner_thread -= 1;
    try std.testing.expectEqual(c.OT_WRONG_THREAD, wrong_thread);
    try std.testing.expectEqual(@as(u32, 99), written);
    // post_stdout (R29): wait above 1 and null outputs are invalid, and outputs stay unchanged; wait=1 without a
    // writer is idle on every platform; a non-terminal fd 1 refuses before consuming output.
    var state: u32 = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_post_stdout(handle, &id, 4, 2, &state, &written));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_post_stdout(handle, &id, 4, 0, null, &written));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_post_stdout(handle, &id, 4, 0, &state, null));
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_session_post_stdout(handle, &foreign, 4, 0, &state, &written));
    try std.testing.expectEqual(@as(u32, 99), state);
    try std.testing.expectEqual(c.OT_OK, ot_session_post_stdout(handle, &id, 0, 1, &state, &written));
    try std.testing.expectEqual(@as(u32, c.OT_STDOUT_IDLE), state);
    try std.testing.expectEqual(@as(u32, 0), written);
    const terminal = if (comptime builtin.os.tag == .windows) false else std.c.isatty(1) == 1;
    if (!terminal) {
        written = 99;
        try std.testing.expectEqual(c.OT_UNSUPPORTED_RESOURCE, ot_session_post_stdout(handle, &id, 4, 0, &state, &written));
        try std.testing.expectEqual(@as(u32, 99), written);
        try std.testing.expectEqual(@as(u64, 0), (try handle.core.raw().getSession(native_id)).completed_bytes);
    }
    try std.testing.expectEqual(@as(u32, 0), writer.calls);
    try std.testing.expectEqual(c.OT_OK, ot_session_drain_output(handle, &id, 4, &written, &writer, Writer.write));
    try std.testing.expectEqual(@as(u32, 2), written);
    writer.result = 0;
    try std.testing.expectEqual(c.OT_OK, ot_session_drain_output(handle, &id, 4, &written, &writer, Writer.write));
    try std.testing.expectEqual(@as(u32, 0), written);
    writer.result = -1;
    written = 99;
    try std.testing.expectEqual(c.OT_OUTPUT_FAILED, ot_session_drain_output(handle, &id, 4, &written, &writer, Writer.write));
    try std.testing.expectEqual(@as(u32, 99), written);
    try std.testing.expectEqual(@as(u64, 2), (try handle.core.raw().getSession(native_id)).completed_bytes);
}

test "Session exit pump ABI validates ownership and preserves rejected outputs" {
    const handle: ?*ContextHandle = try createTestContext(.{ .object_capacity = 2, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const owner = handle.?;
    const id = handleToC(try owner.core.createSession(.{}));
    var result: u32 = 99;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_pump_exit(null, &id, &result));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_pump_exit(handle, null, &result));
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_pump_exit(handle, &id, null));
    var foreign = id;
    foreign.context_id += 1;
    try std.testing.expectEqual(c.OT_WRONG_CONTEXT, ot_session_pump_exit(handle, &foreign, &result));
    owner.owner_thread += 1;
    const thread_status = ot_session_pump_exit(handle, &id, &result);
    owner.owner_thread -= 1;
    try std.testing.expectEqual(c.OT_WRONG_THREAD, thread_status);
    owner.core.mutating = true;
    const busy_status = ot_session_pump_exit(handle, &id, &result);
    owner.core.mutating = false;
    try std.testing.expectEqual(c.OT_CONTEXT_BUSY, busy_status);
    try std.testing.expectEqual(@as(u32, 99), result);
    try std.testing.expectEqual(.open, (try owner.core.raw().getSession(handleFromC(id))).state);
    try std.testing.expectEqual(c.OT_OK, ot_session_pump_exit(handle, &id, &result));
    try std.testing.expectEqual(c.OT_PUMP_CLOSED, result);
    try owner.core.destroy(handleFromC(id));
    result = 99;
    try std.testing.expectEqual(c.OT_STALE_HANDLE, ot_session_pump_exit(handle, &id, &result));
    try std.testing.expectEqual(@as(u32, 99), result);
}

test "Session pump ABIs validate the result record and map every pump status" {
    const handle = try createTestContext(.{ .object_capacity = 2, .render_cells_max = 16 });
    defer std.testing.expectEqual(c.OT_OK, ot_context_destroy(handle)) catch unreachable;
    const native_id = try handle.core.createSession(.{ .chunk_size = 4096, .chunk_count = 3, .span_capacity = 3, .control_capacity = 4096 });
    const id = handleToC(native_id);
    try handle.core.attachSessionRenderer(native_id, 2, 1, .{ .forwarded_env = &.{} });
    const unset: c.ot_session_pump_result = .{ .struct_size = 1, .abi_version = 99, .status = 99, .reserved = 99, .deadline_ns = 99 };
    var record = unset;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_pump(handle, &id, 0, 1, &record));
    record.struct_size = @sizeOf(c.ot_session_pump_result);
    try std.testing.expectEqual(c.OT_UNSUPPORTED_VERSION, ot_session_pump(handle, &id, 0, 1, &record));
    record.abi_version = c.OT_CONTEXT_ABI_VERSION;
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_pump(handle, &id, 0, 0, &record));
    try std.testing.expectEqual(@as(u32, 99), record.status);

    var bytes: [8192]u8 = undefined;
    var seen: [5]bool = @splat(false);
    var now: u64 = 10;
    // Setup, then suspension with its cursor-settle waits, each pumped until idle.
    for (0..2) |phase| {
        if (phase == 0) try handle.core.setupSessionTerminal(native_id, .{}) else try handle.core.suspendSession(native_id);
        for (0..64) |_| {
            try std.testing.expectEqual(c.OT_OK, ot_session_pump(handle, &id, now, 1, &record));
            try std.testing.expectEqual(@as(u32, 0), record.reserved);
            seen[record.status] = true;
            switch (record.status) {
                c.OT_PUMP_OUTPUT_PENDING => while (try handle.core.readOutput(native_id, &bytes)) |ticket| try handle.core.completeOutput(native_id, ticket, .written),
                c.OT_PUMP_WAIT_UNTIL => {
                    try std.testing.expect(record.deadline_ns > now);
                    now = record.deadline_ns;
                },
                c.OT_PUMP_AGAIN => try std.testing.expectEqual(@as(u64, 0), record.deadline_ns),
                c.OT_PUMP_IDLE => break,
                else => return error.TestUnexpectedResult,
            }
        }
    }
    try std.testing.expectEqualSlices(bool, &.{ true, true, true, true, false }, &seen);
    try std.testing.expectEqual(c.OT_INVALID_ARGUMENT, ot_session_pump(handle, &id, now - 1, 1, &record));
    try handle.core.resumeSession(native_id);

    // Exit pumping visits one restoration unit per call until the output closes.
    var exit_seen: [5]bool = @splat(false);
    var status: u32 = 99;
    for (0..64) |_| {
        try std.testing.expectEqual(c.OT_OK, ot_session_pump_exit(handle, &id, &status));
        exit_seen[status] = true;
        if (status == c.OT_PUMP_CLOSED) break;
        while (try handle.core.readOutput(native_id, &bytes)) |ticket| try handle.core.completeOutput(native_id, ticket, .written);
    }
    try std.testing.expect(exit_seen[c.OT_PUMP_OUTPUT_PENDING] and exit_seen[c.OT_PUMP_CLOSED]);
    try std.testing.expectEqual(c.OT_OK, ot_session_pump(handle, &id, now, 1, &record));
    try std.testing.expectEqual(c.OT_PUMP_CLOSED, record.status);
    try handle.core.destroy(native_id);
}

const abi_modules = .{
    @This(),
    editor_transport,
    text_transport,
    unicode_transport,
    terminal_transport,
    input_transport,
    output_transport,
    image_transport,
    video_transport,
    audio_transport,
    clipboard_transport,
    markdown_transport,
};

// The library opts into exports. Each export must match its opentui.h prototype.
// The C header is the source of ABI record types.
pub fn export_symbols() void {
    @setEvalBranchQuota(200_000);
    for (@typeInfo(c).@"struct".decl_names) |name| {
        if (!std.mem.startsWith(u8, name, "ot_")) continue;
        const Prototype = @TypeOf(@field(c, name));
        if (@typeInfo(Prototype) != .@"fn") continue;
        const implementation = find: {
            for (abi_modules) |module| {
                if (@hasDecl(module, name)) break :find &@field(module, name);
            }
            @compileError("Missing checked ABI implementation: " ++ name);
        };
        checkPrototype(name, Prototype, @TypeOf(implementation.*));
        @export(implementation, .{ .name = name });
    }
    for (abi_modules) |module| {
        for (@typeInfo(module).@"struct".decl_names) |name| {
            if (std.mem.startsWith(u8, name, "ot_") and !@hasDecl(c, name))
                @compileError("ABI implementation is not declared in opentui.h: " ++ name);
        }
    }
}

// Scalars must match exactly. A pointer or callback must stay nullable, because C
// callers may pass NULL, must not drop the header's const, and must name the same record.
fn checkPrototype(comptime name: []const u8, comptime Prototype: type, comptime Implementation: type) void {
    const prototype = @typeInfo(Prototype).@"fn";
    const implementation = @typeInfo(Implementation).@"fn";
    if (!std.meta.eql(implementation.attrs.@"callconv", std.lang.CallingConvention.c) or
        implementation.param_types.len != prototype.param_types.len or
        implementation.return_type.? != prototype.return_type.?)
    {
        @compileError("ABI implementation differs from opentui.h: " ++ name);
    }
    for (prototype.param_types, implementation.param_types, 0..) |expected, actual, index| {
        const expected_pointer = nullablePointer(expected.?) orelse {
            if (actual.? != expected.?) prototypeError("scalar differs from opentui.h", name, index);
            continue;
        };
        const actual_pointer = nullablePointer(actual.?) orelse
            prototypeError("pointer must accept NULL", name, index);
        if (expected_pointer.attrs.@"const" and !actual_pointer.attrs.@"const")
            prototypeError("pointer drops const", name, index);
        if (@typeInfo(expected_pointer.child) == .@"struct" and actual_pointer.child != expected_pointer.child)
            prototypeError("record pointer differs from opentui.h", name, index);
        if (@typeInfo(expected_pointer.child) == .@"fn" and actual.? != expected.?)
            prototypeError("callback differs from opentui.h", name, index);
    }
}

fn prototypeError(comptime reason: []const u8, comptime name: []const u8, comptime index: usize) noreturn {
    @compileError(std.fmt.comptimePrint("ABI {s}: {s} argument {d}", .{ reason, name, index }));
}

fn nullablePointer(comptime T: type) ?std.lang.Type.Pointer {
    return switch (@typeInfo(T)) {
        .pointer => |info| if (info.size == .c) info else null,
        .optional => |info| switch (@typeInfo(info.child)) {
            .pointer => |pointer| pointer,
            else => null,
        },
        else => null,
    };
}

// Record layouts, constants, and prototypes are checked by the ABI generator and by
// export_symbols. These checks tie the header to Zig declarations that it does not define.
comptime {
    @setEvalBranchQuota(10_000);
    if (@sizeOf(usize) != 8) @compileError("The OpenTUI C ABI requires a 64-bit target");
    const MousePointerStyle = @import("terminal.zig").MousePointerStyle;
    for (std.meta.tags(MousePointerStyle)) |style| {
        var name: [@tagName(style).len]u8 = undefined;
        _ = std.ascii.upperString(&name, @tagName(style));
        if (@field(c, "OT_MOUSE_POINTER_" ++ name) != @backingInt(style))
            @compileError("OT_MOUSE_POINTER_" ++ name ++ " differs from terminal.MousePointerStyle");
    }
    if (c.OT_MOUSE_POINTER_MAX != std.meta.tags(MousePointerStyle).len - 1)
        @compileError("OT_MOUSE_POINTER_MAX differs from terminal.MousePointerStyle");
    const TextLine = @import("scene.zig").TextLine;
    if (@sizeOf(c.ot_scene_text_line) != @sizeOf(TextLine) or @alignOf(c.ot_scene_text_line) != @alignOf(TextLine))
        @compileError("ot_scene_text_line differs from scene.TextLine");
    for (@typeInfo(TextLine).@"struct".field_names) |name| {
        if (@offsetOf(c.ot_scene_text_line, name) != @offsetOf(TextLine, name))
            @compileError("ot_scene_text_line differs from scene.TextLine: " ++ name);
    }
    if (@import("link.zig").MAX_URL_LENGTH != 512) @compileError("opentui.h documents 512-byte URLs");
    const session = @import("session.zig");
    if (session.program_status_id_bytes_max != 128 or session.program_status_id_segment_bytes_max != 32 or
        session.program_status_id_segments_max != 8 or session.program_status_app_bytes_max != 32 or
        session.program_status_title_bytes_max != 192 or session.program_status_message_bytes_max != 2048)
        @compileError("opentui.h and program-status.mdx document the program status limits");
    if (session.program_resume_bytes_max != 2048 or session.program_resume_argv_max != 64)
        @compileError("opentui.h documents the program resume limits");
}
