//! The libxcb calls the X11 clipboard makes, written in Zig over the socket x11.zig connects.
//!
//! The functions keep libxcb's signatures and the behaviour x11.zig relies on, so the clipboard
//! needs no X11 library at run time. A reply, or the error of a checked request, waits for its
//! cookie; events and the errors of unchecked requests queue in arrival order. Writes block until
//! the socket takes them and reads never block, as in libxcb. Packets handed to the caller are
//! malloc'd and the caller frees them.
const std = @import("std");
const builtin = @import("builtin");
const linux = @import("linux.zig");
const posix_io = @import("posix-io.zig");

pub const symbols: linux.XcbSymbols = .{
    .xcb_connect_to_fd = connectToFd,
    .xcb_connection_has_error = connectionHasError,
    .xcb_disconnect = disconnect,
    .xcb_get_file_descriptor = getFileDescriptor,
    .xcb_get_setup = getSetup,
    .xcb_setup_roots_iterator = setupRootsIterator,
    .xcb_screen_next = screenNext,
    .xcb_poll_for_event = pollForEvent,
    .xcb_poll_for_reply = pollForReply,
    .xcb_discard_reply = discardReply,
    .xcb_request_check = requestCheck,
    .xcb_flush = flush,
    .xcb_generate_id = generateId,
    .xcb_create_window = createWindow,
    .xcb_change_window_attributes = changeWindowAttributes,
    .xcb_destroy_window = destroyWindow,
    .xcb_intern_atom = internAtom,
    .xcb_get_property = getProperty,
    .xcb_change_property = changeProperty,
    .xcb_change_property_checked = changePropertyChecked,
    .xcb_delete_property = deleteProperty,
    .xcb_convert_selection = convertSelection,
    .xcb_set_selection_owner = setSelectionOwner,
    .xcb_get_selection_owner = getSelectionOwner,
    .xcb_send_event = sendEvent,
};

// libxcb's connection error codes.
const CONN_ERROR: c_int = 1;
const CONN_CLOSED_MEM_INSUFFICIENT: c_int = 3;
const CONN_CLOSED_REQ_LEN_EXCEED: c_int = 4;

const READ_CHUNK_SIZE: usize = 64 * 1024;
const PACKET_SIZE_MAX: u64 = std.math.maxInt(i32);
const KEYMAP_NOTIFY: u8 = 11;
const GENERIC_EVENT: u8 = 35;
const GET_INPUT_FOCUS: u8 = 43;
const native_endian = builtin.cpu.arch.endian();
const allocator = std.heap.c_allocator;

const Error = error{ OutOfMemory, ConnectionFailed, RequestTooLong };
// void: errors are events. checked: errors wait for request_check. reply: the reply or error
// waits for poll_for_reply. discard: a reply nobody reads, sent to prove earlier requests done.
const Kind = enum { void, checked, reply, discard };

// A request whose reply or error waits for its cookie.
const Pending = struct {
    sequence: u64,
    discard: bool = false,
    packet: ?[*]u8 = null,
};

const Client = struct {
    fd: std.posix.fd_t,
    error_code: c_int = 0,
    setup: []u32 = &.{},
    maximum_request_bytes: u32 = 0,
    xid_last: u32 = 0,
    // Sequence numbers are 16 bits on the wire; these are widened as libxcb widens them.
    request: u64 = 0, // the last request queued
    request_expected: u64 = 0, // the last request with a reply
    request_read: u64 = 0, // the sequence of the last packet read
    request_completed: u64 = 0, // no more replies or errors come for this request or earlier ones
    output: std.ArrayListUnmanaged(u8) = .empty,
    input: std.ArrayListUnmanaged(u8) = .empty,
    events: std.ArrayListUnmanaged([*]u8) = .empty,
    pending: std.ArrayListUnmanaged(Pending) = .empty,

    fn shutdown(client: *Client, err: Error) void {
        if (client.error_code != 0) return;
        client.error_code = switch (err) {
            error.OutOfMemory => CONN_CLOSED_MEM_INSUFFICIENT,
            error.RequestTooLong => CONN_CLOSED_REQ_LEN_EXCEED,
            error.ConnectionFailed => CONN_ERROR,
        };
    }

    fn handshake(client: *Client, auth: ?*linux.XcbAuthInfo) Error!void {
        const name: []const u8 = if (auth) |info| info.name[0..@intCast(info.name_length)] else &.{};
        const data: []const u8 = if (auth) |info| info.data[0..@intCast(info.data_length)] else &.{};
        const request: extern struct {
            byte_order: u8,
            pad0: u8 = 0,
            major: u16 = 11,
            minor: u16 = 0,
            name_length: u16,
            data_length: u16,
            pad1: u16 = 0,
        } = .{
            .byte_order = if (native_endian == .little) 'l' else 'B',
            .name_length = std.math.cast(u16, name.len) orelse return error.ConnectionFailed,
            .data_length = std.math.cast(u16, data.len) orelse return error.ConnectionFailed,
        };
        try client.output.ensureUnusedCapacity(allocator, @sizeOf(@TypeOf(request)) + padded(name.len) + padded(data.len));
        client.output.appendSliceAssumeCapacity(std.mem.asBytes(&request));
        appendPadded(&client.output, name);
        appendPadded(&client.output, data);
        try client.writeOutput();

        var header: [2]u32 = undefined;
        try client.readExact(std.mem.sliceAsBytes(&header));
        const length = std.mem.sliceAsBytes(&header)[6..8];
        const setup = try allocator.alloc(u32, 2 + @as(usize, std.mem.readInt(u16, length, native_endian)));
        errdefer allocator.free(setup);
        @memcpy(setup[0..2], &header);
        try client.readExact(std.mem.sliceAsBytes(setup[2..]));
        // 0 is Failed and 2 is Authenticate; libxcb writes their reason to stderr, which a TUI owns.
        if (std.mem.sliceAsBytes(setup)[0] != 1) return error.ConnectionFailed;
        try validateSetup(std.mem.sliceAsBytes(setup));
        const fixed: *const linux.XcbSetup = @ptrCast(setup.ptr);
        client.setup = setup;
        client.maximum_request_bytes = @as(u32, fixed.maximum_request_length) * 4;
    }

    fn readExact(client: *Client, buffer: []u8) Error!void {
        var offset: usize = 0;
        while (offset < buffer.len) {
            const count = std.posix.read(client.fd, buffer[offset..]) catch |err| switch (err) {
                error.WouldBlock => {
                    try client.wait(std.posix.POLL.IN);
                    continue;
                },
                else => return error.ConnectionFailed,
            };
            if (count == 0) return error.ConnectionFailed;
            offset += count;
        }
    }

    // Blocks until the socket can take more output or, once connected, has input to read.
    fn wait(client: *Client, events: i16) Error!void {
        const connected = client.setup.len != 0;
        var descriptors = [_]std.posix.pollfd{.{
            .fd = client.fd,
            .events = events | @as(i16, if (connected) std.posix.POLL.IN else 0),
            .revents = 0,
        }};
        _ = std.posix.poll(&descriptors, -1) catch return error.ConnectionFailed;
        const revents = descriptors[0].revents;
        if (revents & std.posix.POLL.NVAL != 0) return error.ConnectionFailed;
        // Reading while a write waits keeps a server that is blocked on its own output going.
        if (connected and revents & (std.posix.POLL.IN | std.posix.POLL.HUP | std.posix.POLL.ERR) != 0) {
            return client.readInput();
        }
        if (revents & events == 0 and revents & (std.posix.POLL.HUP | std.posix.POLL.ERR) != 0) {
            return error.ConnectionFailed;
        }
    }

    fn writeOutput(client: *Client) Error!void {
        var written: usize = 0;
        while (written < client.output.items.len) {
            const rest = client.output.items[written..];
            const result = std.posix.system.sendto(client.fd, rest.ptr, rest.len, std.posix.MSG.NOSIGNAL, null, 0);
            switch (std.posix.errno(result)) {
                .SUCCESS => written += @intCast(result),
                .INTR => {},
                .AGAIN => try client.wait(std.posix.POLL.OUT),
                else => return error.ConnectionFailed,
            }
        }
        client.output.clearRetainingCapacity();
    }

    // One nonblocking read, then every complete packet goes to its waiter or the event queue.
    fn readInput(client: *Client) Error!void {
        const missing = if (packetLength(client.input.items)) |length| length -| client.input.items.len else 0;
        if (missing > PACKET_SIZE_MAX) return error.OutOfMemory;
        try client.input.ensureUnusedCapacity(allocator, @max(READ_CHUNK_SIZE, missing));
        const count = std.posix.read(client.fd, client.input.unusedCapacitySlice()) catch |err| switch (err) {
            error.WouldBlock => return,
            else => return error.ConnectionFailed,
        };
        if (count == 0) return error.ConnectionFailed;
        client.input.items.len += count;

        var offset: usize = 0;
        while (packetLength(client.input.items[offset..])) |length| {
            if (length > PACKET_SIZE_MAX) return error.OutOfMemory;
            if (client.input.items.len - offset < length) break;
            try client.dispatch(client.input.items[offset..][0..@intCast(length)]);
            offset += @intCast(length);
        }
        client.input.replaceRangeAssumeCapacity(0, offset, &.{});
        if (client.input.items.len == 0 and client.input.capacity > 4 * READ_CHUNK_SIZE) client.input.clearAndFree(allocator);
    }

    fn dispatch(client: *Client, packet: []const u8) Error!void {
        const response_type = packet[0];
        if (response_type & 0x7f != KEYMAP_NOTIFY) client.widenRead(std.mem.readInt(u16, packet[2..4], native_endian));
        if (response_type == 0) client.request_completed = client.request_read;
        // No request selects extension events; they are only skipped.
        if (response_type & 0x7f == GENERIC_EVENT) return;
        const index = if (response_type <= 1) client.pendingIndex(client.request_read) else null;
        if (index) |found| if (client.pending.items[found].discard) {
            _ = client.pending.orderedRemove(found);
            return;
        };
        // Errors and events carry the widened sequence after their 32 bytes, as xcb_generic_event_t.
        const size = if (response_type == 1) packet.len else @sizeOf(linux.XcbGenericEvent);
        const copy: [*]u8 = @ptrCast(std.c.malloc(size) orelse return error.OutOfMemory);
        @memcpy(copy[0..packet.len], packet);
        if (response_type != 1) std.mem.writeInt(u32, copy[32..36], @truncate(client.request_read), native_endian);
        if (index) |found| {
            client.pending.items[found].packet = copy;
            return;
        }
        if (response_type == 1) return std.c.free(copy);
        client.events.append(allocator, copy) catch {
            std.c.free(copy);
            return error.OutOfMemory;
        };
    }

    fn widenRead(client: *Client, sequence: u16) void {
        const last = client.request_read;
        var read = (last & ~@as(u64, 0xffff)) | sequence;
        if (read < last) read += 0x10000;
        if (read > client.request_expected) client.request_expected = read;
        client.request_read = read;
        if (read == last) return;
        client.request_completed = read - 1;
        var kept: usize = 0;
        for (client.pending.items) |pending| {
            if (pending.packet == null and pending.sequence <= client.request_completed) continue;
            client.pending.items[kept] = pending;
            kept += 1;
        }
        client.pending.shrinkRetainingCapacity(kept);
    }

    fn widenCookie(client: *const Client, sequence: u32) u64 {
        const widened = (client.request & ~@as(u64, 0xffff_ffff)) | sequence;
        return if (widened > client.request) widened - (1 << 32) else widened;
    }

    fn pendingIndex(client: *const Client, sequence: u64) ?usize {
        for (client.pending.items, 0..) |pending, index| if (pending.sequence == sequence) return index;
        return null;
    }

    // True when the request's reply or error is taken, or when none will come.
    fn takeReply(client: *Client, request: u64, reply: *?*anyopaque, x_error: *?*linux.XcbGenericError) bool {
        if (client.pendingIndex(request)) |index| if (client.pending.items[index].packet) |packet| {
            _ = client.pending.orderedRemove(index);
            if (packet[0] == 0) x_error.* = @ptrCast(@alignCast(packet)) else reply.* = packet;
            return true;
        };
        return request <= client.request_completed;
    }

    fn send(client: *Client, opcode: u8, data: u8, kind: Kind, fixed: []const u8, extra: []const u8) linux.XcbCookie {
        if (client.error_code != 0) return .{ .sequence = 0 };
        // A reply every 65534 requests keeps 16-bit sequences unambiguous; sequence 0 means an error.
        while ((kind != .reply and client.request == client.request_expected + 65534) or
            @as(u32, @truncate(client.request + 1)) == 0)
        {
            client.queue(GET_INPUT_FOCUS, 0, .discard, &.{}, &.{}) catch |err| {
                client.shutdown(err);
                return .{ .sequence = 0 };
            };
        }
        client.queue(opcode, data, kind, fixed, extra) catch |err| {
            client.shutdown(err);
            return .{ .sequence = 0 };
        };
        return .{ .sequence = @truncate(client.request) };
    }

    fn queue(client: *Client, opcode: u8, data: u8, kind: Kind, fixed: []const u8, extra: []const u8) Error!void {
        std.debug.assert(fixed.len % 4 == 0);
        const length = 4 + fixed.len + padded(extra.len);
        // Without BIG-REQUESTS the setup's limit is the largest request; libxcb fails the same way.
        if (length > client.maximum_request_bytes) return error.RequestTooLong;
        try client.output.ensureUnusedCapacity(allocator, length);
        if (kind != .void) try client.pending.append(allocator, .{ .sequence = client.request + 1, .discard = kind == .discard });
        client.request += 1;
        if (kind == .reply or kind == .discard) client.request_expected = client.request;
        var header: [4]u8 = .{ opcode, data, 0, 0 };
        std.mem.writeInt(u16, header[2..4], @intCast(length / 4), native_endian);
        client.output.appendSliceAssumeCapacity(&header);
        client.output.appendSliceAssumeCapacity(fixed);
        appendPadded(&client.output, extra);
    }
};

fn padded(length: usize) usize {
    return std.mem.alignForward(usize, length, 4);
}

fn appendPadded(output: *std.ArrayListUnmanaged(u8), bytes: []const u8) void {
    output.appendSliceAssumeCapacity(bytes);
    output.appendNTimesAssumeCapacity(0, padded(bytes.len) - bytes.len);
}

// Bytes of the packet that starts the input, once its 32-byte head has arrived.
fn packetLength(input: []const u8) ?u64 {
    if (input.len < 32) return null;
    if (input[0] != 1 and input[0] & 0x7f != GENERIC_EVENT) return 32;
    return 32 + 4 * @as(u64, std.mem.readInt(u32, input[4..8], native_endian));
}

// Bytes of the screen at the start of bytes, its depths and visuals included.
fn screenLength(bytes: []const u8) ?usize {
    if (bytes.len < @sizeOf(linux.XcbScreen)) return null;
    var length: usize = @sizeOf(linux.XcbScreen);
    for (0..bytes[@offsetOf(linux.XcbScreen, "allowed_depths_length")]) |_| {
        if (bytes.len - length < 8) return null;
        length += 8 + 24 * @as(usize, std.mem.readInt(u16, bytes[length + 2 ..][0..2], native_endian));
        if (length > bytes.len) return null;
    }
    return length;
}

fn rootsOffset(setup: *const linux.XcbSetup) usize {
    return @sizeOf(linux.XcbSetup) + padded(setup.vendor_length) + 8 * @as(usize, setup.pixmap_formats_length);
}

fn validateSetup(bytes: []const u8) Error!void {
    if (bytes.len < @sizeOf(linux.XcbSetup)) return error.ConnectionFailed;
    const setup: *const linux.XcbSetup = @ptrCast(@alignCast(bytes.ptr));
    if (setup.resource_id_mask == 0) return error.ConnectionFailed;
    var offset = rootsOffset(setup);
    for (0..setup.roots_length) |_| {
        if (offset > bytes.len) return error.ConnectionFailed;
        offset += screenLength(bytes[offset..]) orelse return error.ConnectionFailed;
    }
    if (offset > bytes.len) return error.ConnectionFailed;
}

fn from(connection: *linux.XcbConnection) *Client {
    return @ptrCast(@alignCast(connection));
}

fn connectToFd(fd: c_int, auth: ?*linux.XcbAuthInfo) callconv(.c) ?*linux.XcbConnection {
    const client = allocator.create(Client) catch {
        posix_io.close(fd);
        return null;
    };
    client.* = .{ .fd = fd };
    client.handshake(auth) catch |err| client.shutdown(err);
    return @ptrCast(client);
}

fn connectionHasError(connection: *linux.XcbConnection) callconv(.c) c_int {
    return from(connection).error_code;
}

fn disconnect(connection: *linux.XcbConnection) callconv(.c) void {
    const client = from(connection);
    posix_io.close(client.fd);
    for (client.events.items) |event| std.c.free(event);
    for (client.pending.items) |pending| if (pending.packet) |packet| std.c.free(packet);
    client.events.deinit(allocator);
    client.pending.deinit(allocator);
    client.input.deinit(allocator);
    client.output.deinit(allocator);
    allocator.free(client.setup);
    allocator.destroy(client);
}

fn getFileDescriptor(connection: *linux.XcbConnection) callconv(.c) c_int {
    return from(connection).fd;
}

fn getSetup(connection: *linux.XcbConnection) callconv(.c) *const linux.XcbSetup {
    return @ptrCast(from(connection).setup.ptr);
}

fn setupRootsIterator(setup: *const linux.XcbSetup) callconv(.c) linux.XcbScreenIterator {
    const bytes: [*]u8 = @ptrCast(@constCast(setup));
    return .{ .data = @ptrCast(@alignCast(bytes + rootsOffset(setup))), .remaining = setup.roots_length, .index = 0 };
}

fn screenNext(iterator: *linux.XcbScreenIterator) callconv(.c) void {
    // The setup was validated, so every screen it announces fits.
    const bytes: [*]u8 = @ptrCast(iterator.data);
    iterator.data = @ptrCast(@alignCast(bytes + screenLength(bytes[0..std.math.maxInt(usize)]).?));
    iterator.remaining -= 1;
    iterator.index += 1;
}

fn pollForEvent(connection: *linux.XcbConnection) callconv(.c) ?*linux.XcbGenericEvent {
    const client = from(connection);
    if (client.error_code != 0) return null;
    if (client.events.items.len == 0) client.readInput() catch |err| client.shutdown(err);
    if (client.events.items.len == 0) return null;
    return @ptrCast(@alignCast(client.events.orderedRemove(0)));
}

fn pollForReply(
    connection: *linux.XcbConnection,
    sequence: u32,
    reply: *?*anyopaque,
    x_error: *?*linux.XcbGenericError,
) callconv(.c) c_int {
    const client = from(connection);
    reply.* = null;
    x_error.* = null;
    if (client.error_code != 0) return 1;
    const request = client.widenCookie(sequence);
    if (client.takeReply(request, reply, x_error)) return 1;
    client.readInput() catch |err| {
        client.shutdown(err);
        return 0;
    };
    return @intFromBool(client.takeReply(request, reply, x_error));
}

fn discardReply(connection: *linux.XcbConnection, sequence: u32) callconv(.c) void {
    const client = from(connection);
    if (client.error_code != 0) return;
    const index = client.pendingIndex(client.widenCookie(sequence)) orelse return;
    if (client.pending.items[index].packet) |packet| {
        std.c.free(packet);
        _ = client.pending.orderedRemove(index);
        return;
    }
    client.pending.items[index].discard = true;
}

fn requestCheck(connection: *linux.XcbConnection, cookie: linux.XcbCookie) callconv(.c) ?*linux.XcbGenericError {
    const client = from(connection);
    if (client.error_code != 0) return null;
    const request = client.widenCookie(cookie.sequence);
    var reply: ?*anyopaque = null;
    var x_error: ?*linux.XcbGenericError = null;
    if (request > client.request_completed) {
        // As libxcb, a reply due after the request proves it done; without one, GetInputFocus asks.
        if (request >= client.request_expected) client.queue(GET_INPUT_FOCUS, 0, .discard, &.{}, &.{}) catch |err| {
            client.shutdown(err);
            return null;
        };
        client.writeOutput() catch |err| {
            client.shutdown(err);
            return null;
        };
        while (!client.takeReply(request, &reply, &x_error)) client.wait(0) catch |err| {
            client.shutdown(err);
            return null;
        };
    } else _ = client.takeReply(request, &reply, &x_error);
    std.debug.assert(reply == null);
    return x_error;
}

fn flush(connection: *linux.XcbConnection) callconv(.c) c_int {
    const client = from(connection);
    if (client.error_code != 0) return 0;
    client.writeOutput() catch |err| {
        client.shutdown(err);
        return 0;
    };
    return 1;
}

fn generateId(connection: *linux.XcbConnection) callconv(.c) u32 {
    const client = from(connection);
    if (client.error_code != 0) return std.math.maxInt(u32);
    const setup = getSetup(connection);
    const increment = setup.resource_id_mask & -%setup.resource_id_mask;
    // libxcb asks XC-MISC for more identifiers here; without it the range is spent.
    if (client.xid_last >= setup.resource_id_mask - increment + 1) return std.math.maxInt(u32);
    client.xid_last += increment;
    return client.xid_last | setup.resource_id_base;
}

fn valueBytes(mask: u32, values: ?*const anyopaque) []const u8 {
    const count = @popCount(mask);
    if (count == 0) return &.{};
    const words: [*]const u32 = @ptrCast(@alignCast(values.?));
    return std.mem.sliceAsBytes(words[0..count]);
}

fn createWindow(
    connection: *linux.XcbConnection,
    depth: u8,
    window: u32,
    parent: u32,
    x: i16,
    y: i16,
    width: u16,
    height: u16,
    border_width: u16,
    class: u16,
    visual: u32,
    value_mask: u32,
    values: ?*const anyopaque,
) callconv(.c) linux.XcbCookie {
    const fixed: extern struct {
        window: u32,
        parent: u32,
        x: i16,
        y: i16,
        width: u16,
        height: u16,
        border_width: u16,
        class: u16,
        visual: u32,
        value_mask: u32,
    } = .{ .window = window, .parent = parent, .x = x, .y = y, .width = width, .height = height, .border_width = border_width, .class = class, .visual = visual, .value_mask = value_mask };
    return from(connection).send(1, depth, .void, std.mem.asBytes(&fixed), valueBytes(value_mask, values));
}

fn changeWindowAttributes(connection: *linux.XcbConnection, window: u32, value_mask: u32, values: ?*const anyopaque) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{ window, value_mask };
    return from(connection).send(2, 0, .void, std.mem.asBytes(&fixed), valueBytes(value_mask, values));
}

fn destroyWindow(connection: *linux.XcbConnection, window: u32) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{window};
    return from(connection).send(4, 0, .void, std.mem.asBytes(&fixed), &.{});
}

fn internAtom(connection: *linux.XcbConnection, only_if_exists: u8, name_length: u16, name: [*]const u8) callconv(.c) linux.XcbCookie {
    const fixed = [_]u16{ name_length, 0 };
    return from(connection).send(16, only_if_exists, .reply, std.mem.asBytes(&fixed), name[0..name_length]);
}

fn sendChangeProperty(
    connection: *linux.XcbConnection,
    kind: Kind,
    mode: u8,
    window: u32,
    property: u32,
    property_type: u32,
    format: u8,
    data_length: u32,
    data: ?*const anyopaque,
) linux.XcbCookie {
    const fixed: extern struct { window: u32, property: u32, type: u32, format: u8, pad: [3]u8 = @splat(0), data_length: u32 } = .{
        .window = window,
        .property = property,
        .type = property_type,
        .format = format,
        .data_length = data_length,
    };
    const size = @as(usize, data_length) * (format / 8);
    const bytes: []const u8 = if (size == 0) &.{} else @as([*]const u8, @ptrCast(data.?))[0..size];
    return from(connection).send(18, mode, kind, std.mem.asBytes(&fixed), bytes);
}

fn changeProperty(connection: *linux.XcbConnection, mode: u8, window: u32, property: u32, property_type: u32, format: u8, data_length: u32, data: ?*const anyopaque) callconv(.c) linux.XcbCookie {
    return sendChangeProperty(connection, .void, mode, window, property, property_type, format, data_length, data);
}

fn changePropertyChecked(connection: *linux.XcbConnection, mode: u8, window: u32, property: u32, property_type: u32, format: u8, data_length: u32, data: ?*const anyopaque) callconv(.c) linux.XcbCookie {
    return sendChangeProperty(connection, .checked, mode, window, property, property_type, format, data_length, data);
}

fn deleteProperty(connection: *linux.XcbConnection, window: u32, property: u32) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{ window, property };
    return from(connection).send(19, 0, .void, std.mem.asBytes(&fixed), &.{});
}

fn getProperty(connection: *linux.XcbConnection, delete: u8, window: u32, property: u32, property_type: u32, long_offset: u32, long_length: u32) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{ window, property, property_type, long_offset, long_length };
    return from(connection).send(20, delete, .reply, std.mem.asBytes(&fixed), &.{});
}

fn setSelectionOwner(connection: *linux.XcbConnection, owner: u32, selection: u32, time: u32) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{ owner, selection, time };
    return from(connection).send(22, 0, .void, std.mem.asBytes(&fixed), &.{});
}

fn getSelectionOwner(connection: *linux.XcbConnection, selection: u32) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{selection};
    return from(connection).send(23, 0, .reply, std.mem.asBytes(&fixed), &.{});
}

fn convertSelection(connection: *linux.XcbConnection, requestor: u32, selection: u32, target: u32, property: u32, time: u32) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{ requestor, selection, target, property, time };
    return from(connection).send(24, 0, .void, std.mem.asBytes(&fixed), &.{});
}

fn sendEvent(connection: *linux.XcbConnection, propagate: u8, destination: u32, event_mask: u32, event: [*]const u8) callconv(.c) linux.XcbCookie {
    const fixed = [_]u32{ destination, event_mask };
    return from(connection).send(25, propagate, .void, std.mem.asBytes(&fixed), event[0..32]);
}

const TestServer = struct {
    fds: [2]std.posix.fd_t,

    fn init(setup: []const u8) !TestServer {
        var fds: [2]std.posix.fd_t = undefined;
        const flags = std.posix.SOCK.STREAM | std.posix.SOCK.NONBLOCK | std.posix.SOCK.CLOEXEC;
        if (std.c.socketpair(std.posix.AF.UNIX, flags, 0, &fds) != 0) return error.SocketPairFailed;
        _ = try posix_io.write(fds[1], setup);
        return .{ .fds = fds };
    }

    // Reads what the client wrote so far and returns its length; the buffer keeps the first bytes.
    fn take(server: TestServer, buffer: []u8) usize {
        var length: usize = 0;
        while (std.posix.read(server.fds[1], buffer[@min(length, buffer.len - 512)..])) |count| {
            if (count == 0) break;
            length += count;
        } else |_| {}
        return length;
    }

    // A 32-byte reply, error or event with the given 16-bit sequence and words after it.
    fn send(server: TestServer, response_type: u8, code: u8, sequence: u16, words: []const u32) !void {
        var packet: [32]u8 = @splat(0);
        packet[0] = response_type;
        packet[1] = code;
        std.mem.writeInt(u16, packet[2..4], sequence, native_endian);
        @memcpy(packet[4..][0 .. words.len * 4], std.mem.sliceAsBytes(words));
        _ = try posix_io.write(server.fds[1], &packet);
    }
};

// A setup reply with two screens, the first with one depth of one visual.
fn testSetup(buffer: []u8, status: u8, roots: u8) []u8 {
    var writer: std.Io.Writer = .fixed(buffer);
    writer.writeAll(&.{ status, 0 }) catch unreachable;
    for ([_]u16{ 11, 0, 0 }) |value| writer.writeInt(u16, value, native_endian) catch unreachable;
    for ([_]u32{ 0, 0x00a0_0000, 0x001f_ffff, 0 }) |value| writer.writeInt(u32, value, native_endian) catch unreachable;
    for ([_]u16{ 3, 16 }) |value| writer.writeInt(u16, value, native_endian) catch unreachable;
    writer.writeAll(&.{ roots, 1, 0, 0, 32, 32, 8, 255, 0, 0, 0, 0 }) catch unreachable;
    writer.writeAll("abc\x00" ++ [_]u8{ 24, 32, 32, 0, 0, 0, 0, 0 }) catch unreachable;
    for ([_]u32{ 0x111, 0x222 }, [_]u8{ 1, 0 }) |root, depths| {
        writer.writeInt(u32, root, native_endian) catch unreachable;
        writer.splatByteAll(0, 35) catch unreachable;
        writer.writeByte(depths) catch unreachable;
        if (depths == 0) continue;
        writer.writeAll(&.{ 24, 0, 1, 0, 0, 0, 0, 0 }) catch unreachable;
        writer.splatByteAll(0, 24) catch unreachable;
    }
    std.mem.writeInt(u16, buffer[6..8], @intCast((writer.end - 8) / 4), native_endian);
    return buffer[0..writer.end];
}

test "X11 wire client keeps libxcb's setup, sequence and queue semantics" {
    if (comptime builtin.os.tag != .linux) return error.SkipZigTest;
    var setup_buffer: [256]u8 = undefined;
    // A refused, a challenged and a truncated setup fail the connection with libxcb's codes.
    for ([_]struct { u8, u8, c_int }{ .{ 0, 2, CONN_ERROR }, .{ 2, 2, CONN_ERROR }, .{ 1, 3, CONN_ERROR } }) |case| {
        const server = try TestServer.init(testSetup(&setup_buffer, case[0], case[1]));
        defer posix_io.close(server.fds[1]);
        const connection = connectToFd(server.fds[0], null).?;
        defer disconnect(connection);
        try std.testing.expectEqual(case[2], connectionHasError(connection));
    }

    const server = try TestServer.init(testSetup(&setup_buffer, 1, 2));
    defer posix_io.close(server.fds[1]);
    var name = "MIT-MAGIC-COOKIE-1".*;
    var data = "0123456789abcdef".*;
    var auth: linux.XcbAuthInfo = .{ .name_length = name.len, .name = &name, .data_length = data.len, .data = &data };
    const connection = connectToFd(server.fds[0], &auth).?;
    defer disconnect(connection);
    try std.testing.expectEqual(@as(c_int, 0), connectionHasError(connection));
    var buffer: [1024]u8 = undefined;
    const request = buffer[0..server.take(&buffer)];
    try std.testing.expectEqual(@as(u8, if (native_endian == .little) 'l' else 'B'), request[0]);
    try std.testing.expectEqualStrings(&name, request[12..30]);
    try std.testing.expectEqualStrings(&data, request[32..48]);
    var screens = setupRootsIterator(getSetup(connection));
    try std.testing.expectEqual(@as(u32, 0x111), screens.data.root);
    screenNext(&screens);
    try std.testing.expectEqual(@as(u32, 0x222), screens.data.root);
    try std.testing.expectEqual(@as(c_int, 0), screens.remaining - 1);
    try std.testing.expectEqual(@as(u32, 0x00a0_0001), generateId(connection));

    // Events before a reply stay queued in order; checked errors wait for request_check.
    const atom = internAtom(connection, 0, 9, "CLIPBOARD");
    const property = changePropertyChecked(connection, 0, 1, 2, 3, 8, 40, &buffer);
    _ = destroyWindow(connection, 5);
    const owner = getSelectionOwner(connection, 1);
    try std.testing.expectEqual(@as(c_int, 1), flush(connection));
    const requests = buffer[0..server.take(&buffer)];
    try std.testing.expectEqual(@as(usize, 20 + 64 + 8 + 8), requests.len);
    try std.testing.expectEqualSlices(u8, &.{ 16, 0 }, requests[0..2]);
    try std.testing.expectEqual(@as(u16, 5), std.mem.readInt(u16, requests[2..4], native_endian));
    try std.testing.expectEqualStrings("CLIPBOARD\x00\x00\x00", requests[8..20]);
    try server.send(EVENT_PROPERTY_NOTIFY_TEST, 0, 1, &.{7});
    try server.send(1, 0, 1, &.{ 0, 77 });
    try server.send(0, 3, 2, &.{2});
    try server.send(0, 3, 3, &.{5});
    try server.send(1, 0, 4, &.{ 0, 0x999 });
    var reply: ?*anyopaque = null;
    var x_error: ?*linux.XcbGenericError = null;
    try std.testing.expectEqual(@as(c_int, 1), pollForReply(connection, owner.sequence, &reply, &x_error));
    try std.testing.expectEqual(@as(u32, 0x999), @as(*linux.XcbGetSelectionOwnerReply, @ptrCast(@alignCast(reply.?))).owner);
    std.c.free(reply);
    const event = pollForEvent(connection).?;
    try std.testing.expectEqual(EVENT_PROPERTY_NOTIFY_TEST, event.response_type);
    std.c.free(event);
    const unchecked: *linux.XcbGenericError = @ptrCast(pollForEvent(connection).?);
    try std.testing.expectEqual(@as(u32, 5), unchecked.resource_id);
    try std.testing.expectEqual(@as(u32, 3), unchecked.full_sequence);
    std.c.free(unchecked);
    try std.testing.expect(pollForEvent(connection) == null);
    try std.testing.expectEqual(@as(c_int, 1), pollForReply(connection, atom.sequence, &reply, &x_error));
    try std.testing.expectEqual(@as(u32, 77), @as(*linux.XcbInternAtomReply, @ptrCast(@alignCast(reply.?))).atom);
    std.c.free(reply);
    const checked = requestCheck(connection, property).?;
    try std.testing.expectEqual(@as(u32, 2), checked.full_sequence);
    std.c.free(checked);
    // With no reply due after it, request_check asks GetInputFocus (sequence 6) to prove it done.
    const late = changePropertyChecked(connection, 0, 1, 2, 3, 8, 0, null);
    try server.send(1, 0, 6, &.{0});
    try std.testing.expect(requestCheck(connection, late) == null);
    try std.testing.expectEqual(@as(usize, 24 + 4), server.take(&buffer));
    try std.testing.expectEqual(GET_INPUT_FOCUS, buffer[24]);

    // After 65534 requests without a reply, a discarded GetInputFocus keeps sequences widening.
    var written: usize = 0;
    for (0..65540) |index| {
        _ = destroyWindow(connection, 5);
        if (index % 4096 != 0) continue;
        _ = flush(connection);
        written += server.take(&buffer);
    }
    _ = flush(connection);
    written += server.take(&buffer);
    try std.testing.expectEqual(@as(usize, 65540 * 8 + 4), written);
    try std.testing.expectEqual(@as(u64, 65541), from(connection).request_expected);
    try server.send(1, 0, @truncate(65541), &.{0});
    try server.send(0, 3, @truncate(65546), &.{5});
    const widened: *linux.XcbGenericError = @ptrCast(pollForEvent(connection).?);
    try std.testing.expectEqual(@as(u32, 65546), widened.full_sequence);
    std.c.free(widened);

    // The setup allows 64-byte requests; a longer one fails the connection as libxcb does.
    _ = changeProperty(connection, 0, 1, 2, 3, 8, 40, &buffer);
    try std.testing.expectEqual(@as(c_int, 0), connectionHasError(connection));
    try std.testing.expectEqual(@as(u32, 0), changeProperty(connection, 0, 1, 2, 3, 8, 41, &buffer).sequence);
    try std.testing.expectEqual(CONN_CLOSED_REQ_LEN_EXCEED, connectionHasError(connection));
}

const EVENT_PROPERTY_NOTIFY_TEST: u8 = 28;
