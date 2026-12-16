const std = @import("std");
const builtin = @import("builtin");
const Allocator = std.mem.Allocator;
const ansi = @import("ansi.zig");
const tb = @import("text-buffer.zig");
const tbv = @import("text-buffer-view.zig");
const edv = @import("editor-view.zig");
const math = std.math;
const assert = std.debug.assert;
const fillU32 = @import("utils.zig").fillU32;

const gp = @import("grapheme.zig");
const link = @import("link.zig");
const native_image = @import("image.zig");

const logger = @import("logger.zig");
const utf8 = @import("utf8.zig");
const text_work = @import("text-work.zig");
const api = @import("context_abi_c");

pub const RGBA = ansi.RGBA;
pub const Vec3f = @Vector(3, f32);
pub const Vec4f = @Vector(4, f32);

const TextBuffer = tb.TextBuffer;
const TextBufferView = tbv.TextBufferView;
const EditorView = edv.EditorView;

pub const DEFAULT_SPACE_CHAR: u32 = 32;
/// Bounds segmentation and provisional storage for one checked text draw call.
pub const text_bytes_max: u32 = api.OT_BUFFER_TEXT_BYTES_MAX;

pub fn validateColor(color: RGBA) error{InvalidOptions}!void {
    const intent = ansi.intent(color);
    if (ansi.getMeta(color) != ansi.packMeta(intent, if (intent == .indexed) ansi.slot(color) else 0)) return error.InvalidOptions;
}

/// Checked text accepts controls: layout gives them zero width, and cells never hold them.
pub fn validateTextInput(text: []const u8) error{ TextLimit, InvalidUnicode }!void {
    if (text.len > text_bytes_max) return error.TextLimit;
    if (!std.unicode.utf8ValidateSlice(text)) return error.InvalidUnicode;
}

/// The grapheme pool stores at most this many bytes per cluster.
pub const grapheme_bytes_max = 128;

/// Reports whether one cell may hold a cluster `width` cells wide. The renderer prints cell text
/// as is, so a control code point (C0, DEL, or C1) would move the terminal cursor, the grapheme
/// pool stores at most grapheme_bytes_max bytes, and a cell spans at most gp.glyph_width_max cells.
/// Checked draws write any other cluster as blank cells of its width instead of failing. Text
/// layout gives a lone control zero width.
pub fn isPrintableGlyph(bytes: []const u8, width: u32) bool {
    if (bytes.len > grapheme_bytes_max or width > gp.glyph_width_max) return false;
    return !utf8.containsControl(bytes);
}

/// The code point form of the control rule in isPrintableGlyph, kept for Zig callers of this module.
pub fn isControlCodepoint(codepoint: u32) bool {
    return utf8.isControl(codepoint);
}

const MAX_UNICODE_CODEPOINT: u32 = 0x10FFFF;
const BLOCK_CHAR: u32 = 0x2588; // Full block █
const QUADRANT_CHARS_COUNT = 16;

const GRAYSCALE_CHARS = " .'^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";

pub const BorderSides = packed struct {
    top: bool = false,
    right: bool = false,
    bottom: bool = false,
    left: bool = false,
};

/// Border glyphs and colors per side. lines and colors are top, right, bottom, left;
/// corners are top-left, top-right, bottom-left, bottom-right.
pub const BoxBorder = struct {
    lines: [4]u32,
    corners: [4]u32,
    colors: [4]RGBA,

    pub fn uniform(chars: [*]const u32, color: RGBA) BoxBorder {
        const h = chars[@backingInt(BorderCharIndex.horizontal)];
        const v = chars[@backingInt(BorderCharIndex.vertical)];
        return .{ .lines = .{ h, v, h, v }, .corners = chars[0..4].*, .colors = @splat(color) };
    }

    inline fn line(self: *const BoxBorder, comptime side: usize) u32 {
        return self.lines[side];
    }

    inline fn corner(self: *const BoxBorder, comptime index: usize) u32 {
        return self.corners[index];
    }

    inline fn sideColor(self: *const BoxBorder, comptime side: usize) RGBA {
        return self.colors[side];
    }

    inline fn alphaMin(self: *const BoxBorder) u8 {
        return @min(@min(ansi.alpha(self.colors[0]), ansi.alpha(self.colors[1])), @min(ansi.alpha(self.colors[2]), ansi.alpha(self.colors[3])));
    }

    inline fn alphaMax(self: *const BoxBorder) u8 {
        return @max(@max(ansi.alpha(self.colors[0]), ansi.alpha(self.colors[1])), @max(ansi.alpha(self.colors[2]), ansi.alpha(self.colors[3])));
    }

    fn singleWidth(self: *const BoxBorder) bool {
        for (self.lines ++ self.corners) |char| if (!OptimizedBuffer.isSingleWidthBorderChar(char)) return false;
        return true;
    }
};

pub const BorderCharIndex = enum(u8) {
    topLeft = 0,
    topRight = 1,
    bottomLeft = 2,
    bottomRight = 3,
    horizontal = 4,
    vertical = 5,
    topT = 6,
    bottomT = 7,
    leftT = 8,
    rightT = 9,
    cross = 10,
};

pub const TextSelection = struct {
    start: u32,
    end: u32,
    bgColor: ?RGBA,
    fgColor: ?RGBA,
};

pub const ClipRect = struct {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
};

pub const BufferError = error{
    OutOfMemory,
    InvalidDimensions,
    InvalidUnicode,
    BufferTooSmall,
    GenerationExhausted,
};

pub const BufferArrays = struct {
    char: []u32,
    fg: []RGBA,
    bg: []RGBA,
    attributes: []u32,
};

pub const BufferSnapshot = struct {
    buffer: BufferArrays,
    width: u32,
    height: u32,
    generation: u64,
    pool: *gp.GraphemePool,

    pub fn getRealCharSize(self: *const BufferSnapshot, add_line_breaks: bool) BufferError!u32 {
        return self.resolveChars(null, add_line_breaks, null);
    }

    pub fn writeResolvedChars(
        self: *const BufferSnapshot,
        output: []u8,
        add_line_breaks: bool,
    ) BufferError!u32 {
        return self.resolveChars(output, add_line_breaks, null);
    }

    pub fn writeResolvedCells(
        self: *const BufferSnapshot,
        output: []u8,
        add_line_breaks: bool,
        cell_lengths: []u8,
    ) BufferError!u32 {
        return self.resolveChars(output, add_line_breaks, cell_lengths);
    }

    fn resolveChars(
        self: *const BufferSnapshot,
        output: ?[]u8,
        add_line_breaks: bool,
        cell_lengths: ?[]u8,
    ) BufferError!u32 {
        assert(self.width > 0 and self.height > 0);
        assert(@as(u64, self.width) * self.height == self.buffer.char.len);
        if (cell_lengths) |lengths| {
            if (lengths.len < self.buffer.char.len) return error.BufferTooSmall;
        }
        var written: u32 = 0;
        for (self.buffer.char, 0..) |char_code, index| {
            var encoded: [4]u8 = undefined;
            const bytes: []const u8 = resolved: {
                if (gp.isContinuationChar(char_code)) break :resolved "";
                if (gp.isGraphemeChar(char_code)) {
                    break :resolved self.pool.get(gp.graphemeIdFromChar(char_code)) catch " ";
                }
                const codepoint = if (gp.isImageChar(char_code))
                    quadrantChars[gp.imageFallbackFromChar(char_code)]
                else
                    char_code;
                if (codepoint == 0 or codepoint > MAX_UNICODE_CODEPOINT) break :resolved " ";
                const length = std.unicode.utf8Encode(@intCast(codepoint), &encoded) catch break :resolved " ";
                break :resolved encoded[0..length];
            };
            const length = math.cast(u32, bytes.len) orelse return error.InvalidDimensions;
            const end = math.add(u32, written, length) catch return error.InvalidDimensions;
            if (output) |destination| {
                if (end > destination.len) return error.BufferTooSmall;
                @memcpy(destination[written..end], bytes);
            }
            if (cell_lengths) |lengths| {
                // Pool entries are at most 128 bytes; continuations contribute no bytes.
                assert(length <= std.math.maxInt(u8));
                lengths[index] = @intCast(length);
            }
            written = end;
            if (add_line_breaks and (index + 1) % self.width == 0) {
                const row_end = math.add(u32, written, 1) catch return error.InvalidDimensions;
                if (output) |destination| {
                    if (row_end > destination.len) return error.BufferTooSmall;
                    destination[written] = '\n';
                }
                written = row_end;
            }
        }
        return written;
    }
};

/// One allocation generation. The buffer owns one reference until retirement;
/// each lease owns another. No owner keeps a list of retired storage.
pub const BufferStorage = struct {
    allocator: Allocator,
    buffer: BufferArrays,
    width: u32,
    height: u32,
    generation: u64,
    // Cells each array holds. In-place resizes keep arrays at least as large as the cell count.
    capacity: u32,
    ref_count: u32 = 1,
    retired: bool = false,
    // Requested allocation bytes for this header, its four arrays, trackers, and placements.
    // Shared pool allocations belong to the context, not this storage.
    retained_bytes: u64,
    // One checked owner charges each distinct storage. Raw leases affect only
    // ref_count; tracker growth stays charged until the last checked release.
    lease_budget: ?struct {
        bytes: *u64,
        bytes_max: *const u64,
        checked_ref_count: u32,
    } = null,
    grapheme_tracker: gp.GraphemeTracker,
    link_tracker: link.LinkTracker,
    image_placements: std.ArrayListUnmanaged(OptimizedBuffer.ImagePlacement) = .empty,

    const cell_bytes = 2 * @sizeOf(u32) + 2 * @sizeOf(RGBA);

    fn init(
        allocator: Allocator,
        width: u32,
        height: u32,
        generation: u64,
        pool: *gp.GraphemePool,
        link_pool: *link.LinkPool,
    ) BufferError!*BufferStorage {
        if (width == 0 or height == 0) return error.InvalidDimensions;
        const size = math.mul(u32, width, height) catch return error.InvalidDimensions;
        const array_bytes = math.mul(usize, size, cell_bytes) catch return error.InvalidDimensions;
        const self = try allocator.create(BufferStorage);
        errdefer allocator.destroy(self);
        const chars = try allocator.alloc(u32, size);
        errdefer allocator.free(chars);
        const fg = try allocator.alloc(RGBA, size);
        errdefer allocator.free(fg);
        const bg = try allocator.alloc(RGBA, size);
        errdefer allocator.free(bg);
        const attributes = try allocator.alloc(u32, size);
        const tracker_allocator = self.resourceAllocator();
        self.* = .{
            .allocator = allocator,
            .buffer = .{ .char = chars, .fg = fg, .bg = bg, .attributes = attributes },
            .width = width,
            .height = height,
            .generation = generation,
            .capacity = size,
            .retained_bytes = @as(u64, array_bytes) + @sizeOf(BufferStorage),
            .grapheme_tracker = gp.GraphemeTracker.init(tracker_allocator, pool),
            .link_tracker = link.LinkTracker.init(tracker_allocator, link_pool),
        };
        return self;
    }

    fn retire(self: *BufferStorage) void {
        assert(!self.retired);
        self.retired = true;
        self.release();
    }

    fn snapshot(self: *const BufferStorage) BufferSnapshot {
        return .{
            .buffer = self.buffer,
            .width = self.width,
            .height = self.height,
            .generation = self.generation,
            .pool = self.grapheme_tracker.pool,
        };
    }

    fn release(self: *BufferStorage) void {
        assert(self.ref_count > 0);
        self.ref_count -= 1;
        if (self.ref_count != 0) return;
        assert(self.retired);
        self.grapheme_tracker.deinit();
        self.link_tracker.deinit();
        for (self.image_placements.items) |placement| placement.image.deinit();
        self.image_placements.deinit(self.resourceAllocator());
        self.freeArrays();
        self.allocator.destroy(self);
    }

    fn freeArrays(self: *BufferStorage) void {
        self.allocator.free(self.buffer.char.ptr[0..self.capacity]);
        self.allocator.free(self.buffer.fg.ptr[0..self.capacity]);
        self.allocator.free(self.buffer.bg.ptr[0..self.capacity]);
        self.allocator.free(self.buffer.attributes.ptr[0..self.capacity]);
    }

    /// Resizes storage that only its buffer references, so no lease can observe the old cells.
    /// Leases charge the arrays' full capacity, so capacity stays within half again the cells:
    /// the arrays are reused while that holds, and otherwise every array is replaced before any
    /// is freed, so failure changes nothing.
    fn resizeExclusive(self: *BufferStorage, width: u32, height: u32, cells_max: u32) BufferError!void {
        assert(self.ref_count == 1 and self.lease_budget == null and !self.retired);
        const size = math.mul(u32, width, height) catch return error.InvalidDimensions;
        // The caller bounds the cells, so growth never caps capacity below them.
        assert(size <= cells_max);
        const generation = math.add(u64, self.generation, 1) catch return error.GenerationExhausted;
        if (size > self.capacity or self.capacity > size +| size / 2) {
            // Growing past the old capacity reserves half of it again, so a buffer that grows a row
            // at a time or alternates sizes reallocates rarely. A larger jump or a shrink takes the
            // exact cells. Either way capacity stays within half again the cells.
            const capacity = if (size > self.capacity) @min(cells_max, @max(size, self.capacity +| self.capacity / 2)) else size;
            const chars = try self.allocator.alloc(u32, capacity);
            errdefer self.allocator.free(chars);
            const fg = try self.allocator.alloc(RGBA, capacity);
            errdefer self.allocator.free(fg);
            const bg = try self.allocator.alloc(RGBA, capacity);
            errdefer self.allocator.free(bg);
            const attributes = try self.allocator.alloc(u32, capacity);
            self.retained_bytes = self.retained_bytes - @as(u64, self.capacity) * cell_bytes + @as(u64, capacity) * cell_bytes;
            self.freeArrays();
            self.buffer = .{ .char = chars, .fg = fg, .bg = bg, .attributes = attributes };
            self.capacity = capacity;
        }
        assert(size <= self.capacity and self.capacity <= size +| size / 2);
        self.buffer = .{
            .char = self.buffer.char.ptr[0..size],
            .fg = self.buffer.fg.ptr[0..size],
            .bg = self.buffer.bg.ptr[0..size],
            .attributes = self.buffer.attributes.ptr[0..size],
        };
        self.width = width;
        self.height = height;
        self.generation = generation;
    }

    pub fn ensureTrackerCapacity(self: *BufferStorage, graphemes: u64, links: u64) error{ OutOfMemory, TrackerLimit }!void {
        // Hash maps round to a u32 power-of-two capacity. Reject overflow before allocation.
        const entries_max = ((@as(u64, 1) << 31) - 1) * std.hash_map.default_max_load_percentage / 100;
        if (graphemes > entries_max or links > entries_max) return error.TrackerLimit;
        try self.grapheme_tracker.used_ids.ensureTotalCapacity(@intCast(graphemes));
        try self.link_tracker.used_ids.ensureTotalCapacity(@intCast(links));
    }

    fn resourceAllocator(self: *BufferStorage) Allocator {
        return .{ .ptr = self, .vtable = &.{
            .alloc = trackerAlloc,
            .resize = Allocator.noResize,
            .remap = Allocator.noRemap,
            .free = trackerFree,
        } };
    }

    fn trackerAlloc(ptr: *anyopaque, len: usize, alignment: std.mem.Alignment, ret_addr: usize) ?[*]u8 {
        const self: *BufferStorage = @ptrCast(@alignCast(ptr));
        if (self.lease_budget) |budget| {
            assert(budget.bytes.* <= budget.bytes_max.*);
            if (len > budget.bytes_max.* - budget.bytes.*) return null;
        }
        const result = self.allocator.rawAlloc(len, alignment, ret_addr) orelse return null;
        self.retained_bytes += len;
        if (self.lease_budget) |budget| budget.bytes.* += len;
        return result;
    }

    fn trackerFree(ptr: *anyopaque, memory: []u8, alignment: std.mem.Alignment, ret_addr: usize) void {
        const self: *BufferStorage = @ptrCast(@alignCast(ptr));
        self.allocator.rawFree(memory, alignment, ret_addr);
        self.retained_bytes -= memory.len;
        if (self.lease_budget) |budget| {
            assert(budget.bytes.* >= memory.len);
            budget.bytes.* -= memory.len;
        }
    }
};

/// Move-only owner-thread lease; copying the value does not acquire a reference.
/// The allocator and both pools must outlive release, including after retirement.
/// A snapshot aliases live mutable cells, not a frozen frame. Resize/deinit make
/// it stale, but its arrays and tracked IDs remain allocated until release.
/// Release cannot revoke saved raw aliases. Do not use them after release or
/// change tagged IDs through the arrays without maintaining the trackers.
pub const BufferLease = struct {
    storage: ?*BufferStorage,

    pub const count_max_default: u32 = 4096;
    pub const bytes_max_default: u64 = 64 * 1024 * 1024;

    /// The owner serializes acquisition, publication, and release. Publication
    /// failure must releaseChecked; reserved tracker capacity may remain reusable.
    pub fn acquireChecked(
        target: *OptimizedBuffer,
        count: *u32,
        count_max: u32,
        bytes: *u64,
        bytes_max: *const u64,
    ) error{ LeaseLimit, LeaseBytesLimit, OutOfMemory }!BufferLease {
        if (count.* >= count_max) return error.LeaseLimit;
        const storage = target.storage;
        const already_leased = storage.lease_budget != null;
        assert(bytes.* <= bytes_max.*);
        if (!already_leased and storage.retained_bytes > bytes_max.* - bytes.*) {
            return error.LeaseBytesLimit;
        }
        // A buffer's current storage is never retired, so the lease starts current.
        var lease = target.acquireLease() catch return error.LeaseLimit;
        errdefer lease.release();
        if (!already_leased) {
            // Reserve every cell and one in-flight replacement.
            const entries = @as(u64, storage.buffer.char.len) + 1;
            storage.ensureTrackerCapacity(entries, entries) catch |err| return switch (err) {
                error.TrackerLimit => error.LeaseLimit,
                error.OutOfMemory => error.OutOfMemory,
            };
            if (storage.retained_bytes > bytes_max.* - bytes.*) return error.LeaseBytesLimit;
        }
        if (storage.lease_budget) |*budget| {
            assert(budget.bytes == bytes);
            assert(budget.bytes_max == bytes_max);
            assert(budget.checked_ref_count > 0);
            assert(budget.checked_ref_count <= count.*);
            budget.checked_ref_count += 1;
        } else {
            storage.lease_budget = .{
                .bytes = bytes,
                .bytes_max = bytes_max,
                .checked_ref_count = 1,
            };
            bytes.* += storage.retained_bytes;
        }
        count.* += 1;
        // The first checked lease reserved an entry per cell, so tracked writes cannot fail.
        assert(storage.grapheme_tracker.used_ids.capacity() > storage.buffer.char.len);
        assert(storage.link_tracker.used_ids.capacity() > storage.buffer.char.len);
        return lease;
    }

    /// Consume the registry identity before calling this: reclaiming storage can
    /// reenter the owner through its allocator. Only the last release uncharges it.
    pub fn releaseChecked(self: *BufferLease, count: *u32, bytes: *u64, bytes_max: *const u64) void {
        const storage = self.storage orelse return;
        self.storage = null;
        const budget = &storage.lease_budget.?;
        assert(budget.bytes == bytes);
        assert(budget.bytes_max == bytes_max);
        assert(budget.checked_ref_count > 0);
        assert(budget.checked_ref_count <= count.*);
        budget.checked_ref_count -= 1;
        if (budget.checked_ref_count == 0) {
            assert(bytes.* >= storage.retained_bytes);
            bytes.* -= storage.retained_bytes;
            storage.lease_budget = null;
        }
        count.* -= 1;
        storage.release();
    }

    pub fn isCurrent(self: *const BufferLease) bool {
        const storage = self.storage orelse return false;
        return !storage.retired;
    }

    pub fn snapshot(self: *const BufferLease) error{ LeaseReleased, StaleLease }!BufferSnapshot {
        const storage = self.storage orelse return error.LeaseReleased;
        if (storage.retired) return error.StaleLease;
        return storage.snapshot();
    }

    pub fn release(self: *BufferLease) void {
        const storage = self.storage orelse return;
        self.storage = null;
        storage.release();
    }
};

/// A glyph that a text view draw wrote at column x of its current row.
const MarkBase = struct { x: u32, char: u32 };

/// A cell limit for a text draw.
pub const TextFit = struct {
    /// Cells right of x that the text may cover; zero means no limit.
    max_width: u32 = 0,
    /// For text wider than max_width: keep the glyphs that leave room for an ellipsis, then draw it.
    ellipsis: bool = false,
};

const ellipsis_bytes = "\u{2026}";

/// One glyph of a text row with at least one cell to draw.
const TextGlyph = struct {
    bytes: []const u8,
    x: u32,
    /// Display cells of the whole glyph.
    width: u32,
    /// A blank glyph draws `count` spaces from x. Any other glyph is one cell character.
    blank: bool,
    count: u32,
};

/// Places the glyphs of one text row for drawText and drawTextChecked. Controls and other
/// zero-width clusters take no cells. A tab or a cluster that a cell cannot hold is blank
/// (see isPrintableGlyph): its spaces clip one by one, also left of column 0. Any other glyph
/// draws only when all of its cells are left of end and inside the target's scissor. Every glyph
/// advances by the width it is drawn with, so clipping never moves the visible glyphs.
const TextRow = struct {
    target: *const OptimizedBuffer,
    text: []const u8,
    /// Sparse metadata from utf8.findRenderClusterInfo for text.
    clusters: []const utf8.RenderClusterInfo,
    x: i32,
    y: i32,
    /// The column where the row stops: the target's width, or less for a fitted draw.
    end: i64,
    byte_offset: usize = 0,
    cluster_index: usize = 0,
    advance_cells: u64 = 0,

    const tab_width: u8 = 2;

    fn next(self: *TextRow) ?TextGlyph {
        // A glyph is at most two cells per byte, so the columns fit in i64.
        while (self.x + @as(i64, @intCast(self.advance_cells)) < self.end) {
            const glyph = self.nextGlyph() orelse return null;
            const blank = !isPrintableGlyph(glyph.bytes, glyph.width);
            // A glyph that starts left of column 0 is clipped, even a wide glyph that reaches column 0.
            if (!blank and glyph.x < 0) continue;
            const first: u32 = @intCast(@max(glyph.x, 0));
            const end = @min(glyph.x + glyph.width, self.end);
            const count: u32 = if (!blank) 1 else if (end > first) @intCast(end - first) else 0;
            if (!self.isVisible(first, if (blank) count else glyph.width, blank)) continue;
            return .{ .bytes = glyph.bytes, .x = first, .width = glyph.width, .blank = blank, .count = count };
        }
        return null;
    }

    /// The byte length of the glyphs that end at most `room` cells right of x, or null when the
    /// whole row is at most `max_width` cells wide.
    fn fitBytes(self: *TextRow, room: u64, max_width: u64) ?usize {
        var kept: ?usize = null;
        while (self.advance_cells <= max_width) {
            const start = self.byte_offset;
            _ = self.nextGlyph() orelse return null;
            if (kept == null and self.advance_cells > room) kept = start;
        }
        return kept;
    }

    /// The next glyph with at least one cell, at column x plus the cells before it.
    fn nextGlyph(self: *TextRow) ?struct { bytes: []const u8, x: i64, width: u32 } {
        while (self.byte_offset < self.text.len) {
            const start = self.byte_offset;
            // Unchecked text can be invalid UTF-8, which ends a cluster at another byte.
            while (self.cluster_index < self.clusters.len and self.clusters[self.cluster_index].byte_start < start) {
                self.cluster_index += 1;
            }
            const cluster: ?utf8.RenderClusterInfo = if (self.cluster_index < self.clusters.len and
                self.clusters[self.cluster_index].byte_start == start) self.clusters[self.cluster_index] else null;
            if (cluster) |entry| {
                self.byte_offset += entry.byte_len;
                self.cluster_index += 1;
            } else {
                // Sparse metadata omits zero-width clusters, not their UTF-8 bytes.
                const length = std.unicode.utf8ByteSequenceLength(self.text[start]) catch 1;
                self.byte_offset = @min(start + length, self.text.len);
            }
            const bytes = self.text[start..self.byte_offset];
            const width = if (cluster) |entry| entry.width_cols else utf8.getWidthAt(bytes, 0, tab_width, .hidden, self.target.width_method);
            if (width == 0) continue;
            const glyph_x = self.x + @as(i64, @intCast(self.advance_cells));
            self.advance_cells += width;
            return .{ .bytes = bytes, .x = glyph_x, .width = width };
        }
        return null;
    }

    /// Blank cells need one cell in the scissor; a glyph needs all of its cells left of end and in the scissor.
    fn isVisible(self: *const TextRow, first: u32, cells: u32, blank: bool) bool {
        if (@as(i64, first) + cells > self.end) return false;
        for (0..cells) |offset| {
            const inside = self.target.isPointInScissor(@intCast(first + offset), self.y);
            if (blank and inside) return true;
            if (!blank and !inside) return false;
        }
        return !blank;
    }
};

pub inline fn rgbaEqual(a: RGBA, b: RGBA) bool {
    return a[0] == b[0] and a[1] == b[1] and a[2] == b[2] and a[3] == b[3];
}

pub const Cell = struct {
    char: u32,
    fg: RGBA,
    bg: RGBA,
    attributes: u32,
};

inline fn isPrintableAscii(bytes: []const u8) bool {
    return bytes.len == 1 and bytes[0] >= 0x20 and bytes[0] < 0x7f;
}

/// Index of the first item whose field `key` is at least `value`; items are sorted by `key`.
fn lowerBound(items: anytype, comptime key: []const u8, value: u32, comptime counter: std.meta.FieldEnum(text_work.Counts)) usize {
    var lo: usize = 0;
    var hi = items.len;
    while (lo < hi) : (text_work.add(counter, 1)) {
        const mid = lo + (hi - lo) / 2;
        if (@field(items[mid], key) < value) lo = mid + 1 else hi = mid;
    }
    return lo;
}

inline fn makeCell(char: u32, fg: RGBA, bg: RGBA, attributes: u32) Cell {
    return .{
        .char = char,
        .fg = fg,
        .bg = bg,
        .attributes = attributes,
    };
}

fn isRGBAWithAlpha(color: RGBA) bool {
    return ansi.alpha(color) < 255;
}

inline fn isFullyOpaque(opacity: f32, fg: RGBA, bg: RGBA) bool {
    return opacity == 1.0 and !isRGBAWithAlpha(fg) and !isRGBAWithAlpha(bg);
}

inline fn isFullyTransparent(opacity: f32, fg: RGBA, bg: RGBA) bool {
    return opacity == 0.0 or (ansi.alpha(fg) == 0 and ansi.alpha(bg) == 0);
}

inline fn mulDiv255(a: u32, b: u32) u32 {
    return (a * b + 127) / 255;
}

inline fn roundDiv(n: u32, d: u32) u8 {
    return @intCast((n + d / 2) / d);
}

fn blendColors(src: RGBA, dst0: RGBA, backdrop: ?RGBA) RGBA {
    const sa = @as(u32, ansi.alpha(src));

    if (sa == 0) return dst0;

    const dst = if (ansi.alpha(dst0) == 0) (backdrop orelse dst0) else dst0;
    if (sa == 255) return ansi.rgbColor(ansi.red(src), ansi.green(src), ansi.blue(src), 255);

    const da = @as(u32, ansi.alpha(dst));
    const inv = 255 - sa;
    const out_a = sa + mulDiv255(da, inv);

    if (out_a == 0) return ansi.rgbColor(0, 0, 0, 0);

    if (da == 255) {
        return ansi.rgbColor(
            @intCast((@as(u32, ansi.red(src)) * sa + @as(u32, ansi.red(dst)) * inv + 127) / 255),
            @intCast((@as(u32, ansi.green(src)) * sa + @as(u32, ansi.green(dst)) * inv + 127) / 255),
            @intCast((@as(u32, ansi.blue(src)) * sa + @as(u32, ansi.blue(dst)) * inv + 127) / 255),
            255,
        );
    }

    return ansi.rgbColor(
        roundDiv(@as(u32, ansi.red(src)) * sa + mulDiv255(@as(u32, ansi.red(dst)) * da, inv), out_a),
        roundDiv(@as(u32, ansi.green(src)) * sa + mulDiv255(@as(u32, ansi.green(dst)) * da, inv), out_a),
        roundDiv(@as(u32, ansi.blue(src)) * sa + mulDiv255(@as(u32, ansi.blue(dst)) * da, inv), out_a),
        @intCast(out_a),
    );
}

inline fn opacityToU8(opacity: f32) u8 {
    return ansi.rgbaComponentToU8(opacity);
}

fn applyOpacity(color: RGBA, opacity: u8) RGBA {
    return ansi.packRGBA8(
        ansi.red(color),
        ansi.green(color),
        ansi.blue(color),
        @intCast(mulDiv255(@as(u32, ansi.alpha(color)), opacity)),
        ansi.getMeta(color),
    );
}

/// Optimized buffer for terminal rendering
pub const OptimizedBuffer = struct {
    pub const ImagePlacement = struct {
        placement_id: u32,
        image_handle: u32,
        image: *native_image.Image,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        pixel_width: u32,
        pixel_height: u32,
        source_x: u32,
        source_y: u32,
        source_width: u32,
        source_height: u32,
        opacity: u8,
        protocol: native_image.RenderProtocol,
    };

    buffer: BufferArrays,
    storage: *BufferStorage,
    owner_context_id: u64 = 0,
    cells_max: u32 = math.maxInt(u32),
    ref_count: u32 = 1,
    width: u32,
    height: u32,
    respectAlpha: bool,
    blendBackdropColor: ?RGBA,
    allocator: Allocator,
    pool: *gp.GraphemePool,
    link_pool: *link.LinkPool,
    logger: *const logger.Logger,

    grapheme_tracker: *gp.GraphemeTracker,
    link_tracker: *link.LinkTracker,
    width_method: utf8.WidthMethod,
    id: []const u8,
    scissor_stack: std.ArrayListUnmanaged(ClipRect),
    opacity_stack: std.ArrayListUnmanaged(f32),
    image_placements: *std.ArrayListUnmanaged(ImagePlacement),
    // Text lines that draws visited.
    test_text_lines: if (builtin.is_test) u64 else void = if (builtin.is_test) 0 else {},

    const InitOptions = struct {
        respectAlpha: bool = false,
        blendBackdropColor: ?RGBA = null,
        pool: *gp.GraphemePool,
        width_method: utf8.WidthMethod = .unicode,
        id: []const u8 = "unnamed buffer",
        link_pool: *link.LinkPool,
        logger: *const logger.Logger = logger.processLogger(),
    };

    const BoxTitleLayout = struct {
        shouldDraw: bool = false,
        startX: i32 = 0,
        endX: i32 = 0,
    };

    pub fn init(allocator: Allocator, width: u32, height: u32, options: InitOptions) BufferError!*OptimizedBuffer {
        if (width == 0 or height == 0) {
            options.logger.warn("OptimizedBuffer.init: Invalid dimensions {}x{}", .{ width, height });
            return BufferError.InvalidDimensions;
        }

        const storage = try BufferStorage.init(allocator, width, height, 1, options.pool, options.link_pool);
        errdefer storage.retire();

        const self = allocator.create(OptimizedBuffer) catch return BufferError.OutOfMemory;
        errdefer allocator.destroy(self);

        const owned_id = allocator.dupe(u8, options.id) catch return BufferError.OutOfMemory;

        self.* = .{
            .buffer = storage.buffer,
            .storage = storage,
            .width = width,
            .height = height,
            .respectAlpha = options.respectAlpha,
            .blendBackdropColor = options.blendBackdropColor,
            .allocator = allocator,
            .pool = options.pool,
            .link_pool = options.link_pool,
            .logger = options.logger,
            .grapheme_tracker = &storage.grapheme_tracker,
            .link_tracker = &storage.link_tracker,
            .width_method = options.width_method,
            .id = owned_id,
            .scissor_stack = .empty,
            .opacity_stack = .empty,
            .image_placements = &storage.image_placements,
        };

        @memset(self.buffer.char, 0);
        @memset(self.buffer.fg, ansi.rgbColor(0, 0, 0, 0));
        @memset(self.buffer.bg, ansi.rgbColor(0, 0, 0, 0));
        @memset(self.buffer.attributes, 0);

        return self;
    }

    /// Acquisition cannot allocate. The owning context must also bound its total
    /// leases and distinct pinned storage bytes, including retired generations.
    pub fn acquireLease(self: *OptimizedBuffer) error{LeaseLimitExceeded}!BufferLease {
        assert(!self.storage.retired);
        if (self.storage.ref_count == math.maxInt(u32)) return error.LeaseLimitExceeded;
        self.storage.ref_count += 1;
        return .{ .storage = self.storage };
    }

    // Raw getters do not pin storage. Use acquireLease across resize/deinit.
    pub fn getCharPtr(self: *OptimizedBuffer) [*]u32 {
        return self.buffer.char.ptr;
    }

    pub fn getFgPtr(self: *OptimizedBuffer) [*]RGBA {
        return self.buffer.fg.ptr;
    }

    pub fn getBgPtr(self: *OptimizedBuffer) [*]RGBA {
        return self.buffer.bg.ptr;
    }

    pub fn getAttributesPtr(self: *OptimizedBuffer) [*]u32 {
        return self.buffer.attributes.ptr;
    }

    pub fn deinit(self: *OptimizedBuffer) void {
        assert(self.ref_count > 0);
        self.ref_count -= 1;
        if (self.ref_count != 0) return;
        const allocator = self.allocator;
        defer allocator.destroy(self);

        self.opacity_stack.deinit(self.allocator);
        self.scissor_stack.deinit(self.allocator);
        self.storage.retire();
        self.allocator.free(self.id);
        self.* = undefined;
    }

    pub fn retain(self: *OptimizedBuffer) error{ObjectLimit}!void {
        if (self.ref_count == math.maxInt(u32)) return error.ObjectLimit;
        self.ref_count += 1;
    }

    pub fn getCurrentScissorRect(self: *const OptimizedBuffer) ?ClipRect {
        if (self.scissor_stack.items.len == 0) return null;
        return self.scissor_stack.items[self.scissor_stack.items.len - 1];
    }

    pub fn isPointInScissor(self: *const OptimizedBuffer, x: i32, y: i32) bool {
        const scissor = self.getCurrentScissorRect() orelse return true;
        return x >= scissor.x and x < scissor.x + @as(i32, @intCast(scissor.width)) and
            y >= scissor.y and y < scissor.y + @as(i32, @intCast(scissor.height));
    }

    /// Reports whether a cell is inside the buffer and the active scissor. The bounds check runs
    /// first because a u32 coordinate at or above 2^31 does not fit in the signed scissor
    /// coordinates.
    fn isCellInBufferAndScissor(self: *const OptimizedBuffer, x: u32, y: u32) bool {
        if (x >= self.width or y >= self.height) return false;
        return self.isPointInScissor(@intCast(x), @intCast(y));
    }

    pub fn isRectInScissor(self: *const OptimizedBuffer, x: i32, y: i32, width: u32, height: u32) bool {
        const scissor = self.getCurrentScissorRect() orelse return true;

        const rect_end_x = x + @as(i32, @intCast(width));
        const rect_end_y = y + @as(i32, @intCast(height));
        const scissor_end_x = scissor.x + @as(i32, @intCast(scissor.width));
        const scissor_end_y = scissor.y + @as(i32, @intCast(scissor.height));

        return !(x >= scissor_end_x or rect_end_x <= scissor.x or
            y >= scissor_end_y or rect_end_y <= scissor.y);
    }

    pub fn clipRectToScissor(self: *const OptimizedBuffer, x: i32, y: i32, width: u32, height: u32) ?ClipRect {
        const scissor = self.getCurrentScissorRect() orelse return ClipRect{
            .x = x,
            .y = y,
            .width = width,
            .height = height,
        };

        const rect_end_x = x + @as(i32, @intCast(width));
        const rect_end_y = y + @as(i32, @intCast(height));
        const scissor_end_x = scissor.x + @as(i32, @intCast(scissor.width));
        const scissor_end_y = scissor.y + @as(i32, @intCast(scissor.height));

        const intersect_x = @max(x, scissor.x);
        const intersect_y = @max(y, scissor.y);
        const intersect_end_x = @min(rect_end_x, scissor_end_x);
        const intersect_end_y = @min(rect_end_y, scissor_end_y);

        if (intersect_x >= intersect_end_x or intersect_y >= intersect_end_y) {
            return null; // No intersection
        }

        return .{
            .x = intersect_x,
            .y = intersect_y,
            .width = @intCast(intersect_end_x - intersect_x),
            .height = @intCast(intersect_end_y - intersect_y),
        };
    }

    pub fn pushScissorRect(self: *OptimizedBuffer, x: i32, y: i32, width: u32, height: u32) !void {
        var rect: ClipRect = .{
            .x = x,
            .y = y,
            .width = width,
            .height = height,
        };

        // Intersect with current scissor (if any) so nested scissor rects always clip to parents.
        if (self.getCurrentScissorRect() != null) {
            const intersect = self.clipRectToScissor(rect.x, rect.y, rect.width, rect.height);
            if (intersect) |clipped| {
                rect = clipped;
            } else {
                // Completely outside current scissor; push a degenerate rect so nothing renders.
                rect = ClipRect{ .x = 0, .y = 0, .width = 0, .height = 0 };
            }
        }

        try self.scissor_stack.append(self.allocator, rect);
    }

    pub fn popScissorRect(self: *OptimizedBuffer) void {
        if (self.scissor_stack.items.len > 0) {
            _ = self.scissor_stack.pop();
        }
    }

    pub fn clearScissorRects(self: *OptimizedBuffer) void {
        self.scissor_stack.clearRetainingCapacity();
    }

    /// Get the current effective opacity (product of all stacked opacities)
    pub fn getCurrentOpacity(self: *const OptimizedBuffer) f32 {
        if (self.opacity_stack.items.len == 0) return 1.0;
        return self.opacity_stack.items[self.opacity_stack.items.len - 1];
    }

    /// Push an opacity value onto the stack. The effective opacity is multiplied with the current.
    pub fn pushOpacity(self: *OptimizedBuffer, opacity: f32) !void {
        const current = self.getCurrentOpacity();
        const effective = current * std.math.clamp(opacity, 0.0, 1.0);
        try self.opacity_stack.append(self.allocator, effective);
    }

    /// Pop an opacity value from the stack
    pub fn popOpacity(self: *OptimizedBuffer) void {
        if (self.opacity_stack.items.len > 0) {
            _ = self.opacity_stack.pop();
        }
    }

    /// Clear all opacity values from the stack
    pub fn clearOpacity(self: *OptimizedBuffer) void {
        self.opacity_stack.clearRetainingCapacity();
    }

    /// Owns an unpublished replacement. Commit or deinit before resizing or
    /// destroying the target buffer. Preparing leaves existing leases current.
    pub const PreparedResize = struct {
        target: *OptimizedBuffer,
        storage: ?*BufferStorage = null,

        pub fn deinit(self: *PreparedResize) void {
            const storage = self.storage orelse return;
            self.storage = null;
            storage.retire();
        }

        pub fn commit(self: *PreparedResize) void {
            const storage = self.storage orelse return;
            const target = self.target;
            const previous = target.storage;
            assert(storage.generation - 1 == previous.generation);
            self.storage = null;
            target.adoptStorage(storage);
            target.clear(ansi.rgbColor(0, 0, 0, 255), null);
            previous.retire();
        }
    };

    /// The buffer mirrors its storage's arrays, size, and trackers for direct field access.
    fn adoptStorage(self: *OptimizedBuffer, storage: *BufferStorage) void {
        self.storage = storage;
        self.buffer = storage.buffer;
        self.width = storage.width;
        self.height = storage.height;
        self.grapheme_tracker = &storage.grapheme_tracker;
        self.link_tracker = &storage.link_tracker;
        self.image_placements = &storage.image_placements;
    }

    /// Returns whether the size differs from the current one. The same size is a no-op.
    fn checkResize(self: *const OptimizedBuffer, width: u32, height: u32) BufferError!bool {
        if (self.width == width and self.height == height) return false;
        if (width == 0 or height == 0) return BufferError.InvalidDimensions;
        const cells = math.mul(u32, width, height) catch return error.InvalidDimensions;
        if (cells > self.cells_max) return error.InvalidDimensions;
        return true;
    }

    pub fn prepareResize(self: *OptimizedBuffer, width: u32, height: u32) BufferError!PreparedResize {
        if (!try self.checkResize(width, height)) return .{ .target = self };
        const generation = math.add(u64, self.storage.generation, 1) catch return error.GenerationExhausted;
        return .{
            .target = self,
            .storage = try BufferStorage.init(self.allocator, width, height, generation, self.pool, self.link_pool),
        };
    }

    pub fn resize(self: *OptimizedBuffer, width: u32, height: u32) BufferError!void {
        const storage = self.storage;
        if (storage.ref_count != 1 or storage.lease_budget != null) {
            var prepared = try self.prepareResize(width, height);
            prepared.commit();
            return;
        }
        if (!try self.checkResize(width, height)) return;
        // Replacing unleased storage would only trade the arrays for fresh pages of the same size.
        try storage.resizeExclusive(width, height, self.cells_max);
        self.adoptStorage(storage);
        self.clear(ansi.rgbColor(0, 0, 0, 255), null);
        // A replacement generation starts without tracker or placement capacity, which leases charge.
        storage.grapheme_tracker.used_ids.clearAndFree();
        storage.link_tracker.used_ids.clearAndFree();
        storage.image_placements.clearAndFree(storage.resourceAllocator());
        assert(storage.retained_bytes == @sizeOf(BufferStorage) + @as(u64, storage.capacity) * BufferStorage.cell_bytes);
    }

    fn coordsToIndex(self: *const OptimizedBuffer, x: u32, y: u32) u32 {
        return y * self.width + x;
    }

    fn indexToCoords(self: *const OptimizedBuffer, index: u32) struct { x: u32, y: u32 } {
        return .{
            .x = index % self.width,
            .y = index / self.width,
        };
    }

    pub fn clear(self: *OptimizedBuffer, bg: RGBA, char: ?u32) void {
        const cellChar = char orelse DEFAULT_SPACE_CHAR;
        self.link_tracker.clear();
        self.grapheme_tracker.clear();
        self.clearImagePlacements();
        fillU32(self.buffer.char, cellChar);
        fillU32(self.buffer.attributes, 0);
        @memset(self.buffer.fg, ansi.rgbColor(255, 255, 255, 255));
        @memset(self.buffer.bg, bg);
    }

    /// Clear rows [top, bottom) as clear does, releasing the grapheme and link references of
    /// their cells. Wide graphemes stay within their row, so no span crosses the edge.
    /// Placements stay; a buffer with placements is cleared whole.
    pub fn clearRows(self: *OptimizedBuffer, top: u32, bottom: u32, bg: RGBA, char: ?u32) void {
        assert(top <= bottom and bottom <= self.height);
        const start = top * self.width;
        const end = bottom * self.width;
        for (self.buffer.char[start..end], self.buffer.attributes[start..end]) |cell, attributes| {
            if (gp.isGraphemeChar(cell)) self.grapheme_tracker.remove(gp.graphemeIdFromChar(cell));
            const link_id = ansi.TextAttributes.getLinkId(attributes);
            if (link_id != 0) self.link_tracker.removeCellRef(link_id);
        }
        fillU32(self.buffer.char[start..end], char orelse DEFAULT_SPACE_CHAR);
        fillU32(self.buffer.attributes[start..end], 0);
        @memset(self.buffer.fg[start..end], ansi.rgbColor(255, 255, 255, 255));
        @memset(self.buffer.bg[start..end], bg);
    }

    fn clearImagePlacements(self: *OptimizedBuffer) void {
        for (self.image_placements.items) |placement| placement.image.deinit();
        self.image_placements.clearRetainingCapacity();
    }

    pub fn syncImagePlacements(self: *OptimizedBuffer, source: *const OptimizedBuffer) error{ OutOfMemory, TrackerLimit }!void {
        assert(self != source);
        for (source.image_placements.items) |placement| {
            if (placement.image.ref_count > math.maxInt(u32) - source.image_placements.items.len) return error.TrackerLimit;
        }
        try self.image_placements.ensureTotalCapacity(self.storage.resourceAllocator(), source.image_placements.items.len);
        self.clearImagePlacements();
        for (source.image_placements.items) |placement| {
            placement.image.retain();
            self.image_placements.appendAssumeCapacity(placement);
        }
    }

    /// Replace all cells and references, without compositing or applying draw state.
    /// Rejection preserves both buffers; reserved tracking capacity may remain.
    pub fn copyFrom(self: *OptimizedBuffer, source: *const OptimizedBuffer) !void {
        assert(self.pool == source.pool and self.link_pool == source.link_pool);
        if (self.storage == source.storage or self.width != source.width or self.height != source.height) {
            return error.InvalidOptions;
        }
        try source.checkImageResources();
        try self.checkImageResources();
        inline for (.{ source.grapheme_tracker, source.link_tracker }) |tracker| {
            var ids = tracker.used_ids.keyIterator();
            while (ids.next()) |id| {
                const refs = try tracker.pool.getRefcount(id.*);
                assert(refs > 0);
                if (refs == math.maxInt(u32)) return error.TrackerLimit;
            }
        }
        try self.storage.ensureTrackerCapacity(
            source.grapheme_tracker.used_ids.count(),
            source.link_tracker.used_ids.count(),
        );
        try self.syncImagePlacements(source);

        // Source membership pins each ID, so rebuilding the preallocated trackers
        // retains live IDs without first-use interning.
        self.grapheme_tracker.clear();
        var graphemes = source.grapheme_tracker.used_ids.iterator();
        while (graphemes.next()) |entry| {
            const id = entry.key_ptr.*;
            self.grapheme_tracker.add(id);
            self.grapheme_tracker.used_ids.getPtr(id).?.* = entry.value_ptr.*;
        }
        self.link_tracker.clear();
        var links = source.link_tracker.used_ids.iterator();
        while (links.next()) |entry| {
            const id = entry.key_ptr.*;
            self.link_tracker.addCellRef(id);
            self.link_tracker.used_ids.getPtr(id).?.* = entry.value_ptr.*;
        }
        @memcpy(self.buffer.char, source.buffer.char);
        @memcpy(self.buffer.fg, source.buffer.fg);
        @memcpy(self.buffer.bg, source.buffer.bg);
        @memcpy(self.buffer.attributes, source.buffer.attributes);
    }

    /// Write a single cell and update link tracker. No grapheme tracking,
    /// span cleanup, or continuation propagation.
    pub fn setRaw(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        const index = self.validateAndIndex(x, y) orelse return;
        self.writeCellAndLinks(index, cell);
    }

    /// Like set(), but without span cleanup. Writes the cell, its continuation
    /// cells (for width-2+ graphemes), and updates grapheme/link trackers.
    ///
    /// Intended for the renderer's diff loop where cells are synced from an
    /// authoritative source buffer. Span cleanup is skipped because it can
    /// destroy continuation cells that were correctly written by an earlier
    /// iteration of the same left-to-right pass (issue #723).
    pub fn syncCell(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        self.setInternal(false, x, y, cell);
    }

    pub fn set(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        self.setInternal(true, x, y, cell);
    }

    fn setInternal(self: *OptimizedBuffer, comptime span_cleanup: bool, x: u32, y: u32, cell: Cell) void {
        const index = self.validateAndIndex(x, y) orelse return;
        const prev_char = self.buffer.char[index];
        if (!gp.isClusterChar(prev_char) and !gp.isGraphemeChar(cell.char)) {
            self.writeCellAndLinks(index, cell);
            return;
        }
        self.setClusterInternal(span_cleanup, x, y, index, prev_char, cell);
    }

    noinline fn setClusterInternal(
        self: *OptimizedBuffer,
        comptime span_cleanup: bool,
        x: u32,
        y: u32,
        index: u32,
        prev_char: u32,
        cell: Cell,
    ) void {
        @branchHint(.cold);
        const new_link_id = ansi.TextAttributes.getLinkId(cell.attributes);
        // Cleanup can remove the last old cell using the replacement's link.
        if (new_link_id != 0) self.link_tracker.addCellRef(new_link_id);
        defer if (new_link_id != 0) self.link_tracker.removeCellRef(new_link_id);
        var tracker_replaced = false;

        const new_start_id: ?u32 = if (gp.isGraphemeChar(cell.char) and
            x + gp.charRightExtent(cell.char) + 1 <= self.width)
            gp.graphemeIdFromChar(cell.char)
        else
            null;

        if (!span_cleanup) {
            const old_start_id: ?u32 = if (gp.isGraphemeChar(prev_char)) gp.graphemeIdFromChar(prev_char) else null;
            if (old_start_id != null or new_start_id != null) {
                self.grapheme_tracker.replace(old_start_id, new_start_id);
                tracker_replaced = true;
            }
        } else if (gp.isClusterChar(prev_char) and prev_char != cell.char) {
            // If overwriting a grapheme span (start or continuation) with a different char, clear that span first
            const row_start: u32 = y * self.width;
            const id = gp.graphemeIdFromChar(prev_char);

            if (new_start_id) |new_id| self.grapheme_tracker.add(new_id);
            tracker_replaced = true;

            // The span's cells hold its ID and their offset from its start.
            const span_start = index - @min(gp.charLeftExtent(prev_char), index - row_start);
            const span_end = @min(span_start + gp.glyph_width_max, row_start + self.width);

            for (span_start..span_end) |span_i| {
                const span_char = self.buffer.char[span_i];
                if (!gp.isClusterChar(span_char) or gp.graphemeIdFromChar(span_char) != id) continue;
                if (gp.charLeftExtent(span_char) != span_i - span_start) continue;
                // Overlaps can leave continuations after their start was replaced.
                if (gp.isGraphemeChar(span_char)) self.grapheme_tracker.remove(id);
                const span_link_id = ansi.TextAttributes.getLinkId(self.buffer.attributes[span_i]);
                if (span_link_id != 0) self.link_tracker.removeCellRef(span_link_id);
                self.buffer.char[span_i] = @intCast(DEFAULT_SPACE_CHAR);
                self.buffer.attributes[span_i] = 0;
            }
        }

        if (gp.isGraphemeChar(cell.char)) {
            const right = gp.charRightExtent(cell.char);
            const width: u32 = 1 + right;

            if (x + width > self.width) {
                const end_of_line = (y + 1) * self.width;
                var eol_i = index;
                while (eol_i < end_of_line) : (eol_i += 1) {
                    const eol_char = self.buffer.char[eol_i];
                    // The start at index was already accounted for above.
                    if (eol_i != index and gp.isGraphemeChar(eol_char)) {
                        self.grapheme_tracker.remove(gp.graphemeIdFromChar(eol_char));
                    }
                    const eol_link_id = ansi.TextAttributes.getLinkId(self.buffer.attributes[eol_i]);
                    if (eol_link_id != 0) self.link_tracker.removeCellRef(eol_link_id);
                }
                @memset(self.buffer.char[index..end_of_line], @intCast(DEFAULT_SPACE_CHAR));
                @memset(self.buffer.attributes[index..end_of_line], cell.attributes);
                @memset(self.buffer.fg[index..end_of_line], cell.fg);
                @memset(self.buffer.bg[index..end_of_line], cell.bg);
                if (new_link_id != 0) {
                    for (index..end_of_line) |_| self.link_tracker.addCellRef(new_link_id);
                }
                return;
            }

            self.writeCellAndLinks(index, cell);

            const id: u32 = gp.graphemeIdFromChar(cell.char);
            const is_same_grapheme_start = gp.isGraphemeChar(prev_char) and prev_char == cell.char;
            if (!tracker_replaced and !is_same_grapheme_start) {
                self.grapheme_tracker.add(id);
            }

            if (right > 0) {
                const row_end_index: u32 = (y * self.width) + self.width - 1;
                assert(right <= row_end_index - index);
                var cont_i: u32 = 1;
                while (cont_i <= right) : (cont_i += 1) {
                    const cont_index = index + cont_i;
                    const cont_char = self.buffer.char[cont_index];
                    if (gp.isGraphemeChar(cont_char)) {
                        const old_id = gp.graphemeIdFromChar(cont_char);
                        self.grapheme_tracker.remove(old_id);
                        if (span_cleanup) {
                            // Ordinary writes must not leave a tail outside the new span.
                            const tail_end = cont_index + @min(
                                gp.charRightExtent(cont_char),
                                row_end_index - cont_index,
                            );
                            var tail_i = index + width;
                            while (tail_i <= tail_end) : (tail_i += 1) {
                                const tail_char = self.buffer.char[tail_i];
                                if (!gp.isContinuationChar(tail_char) or gp.graphemeIdFromChar(tail_char) != old_id) continue;
                                if (gp.charLeftExtent(tail_char) != tail_i - cont_index) continue;
                                const tail_link_id = ansi.TextAttributes.getLinkId(self.buffer.attributes[tail_i]);
                                if (tail_link_id != 0) self.link_tracker.removeCellRef(tail_link_id);
                                self.buffer.char[tail_i] = DEFAULT_SPACE_CHAR;
                                self.buffer.attributes[tail_i] = 0;
                            }
                        }
                    }
                    const cont_link_id = ansi.TextAttributes.getLinkId(self.buffer.attributes[cont_index]);
                    if (cont_link_id != 0) self.link_tracker.removeCellRef(cont_link_id);
                }

                @memset(self.buffer.fg[index + 1 .. index + 1 + right], cell.fg);
                @memset(self.buffer.bg[index + 1 .. index + 1 + right], cell.bg);
                @memset(self.buffer.attributes[index + 1 .. index + 1 + right], cell.attributes);
                var k: u32 = 1;
                while (k <= right) : (k += 1) {
                    self.buffer.char[index + k] = gp.packContinuation(k, id);
                    if (new_link_id != 0) self.link_tracker.addCellRef(new_link_id);
                }
            }
        } else {
            self.writeCellAndLinks(index, cell);
        }
    }

    /// Validate coordinates and return buffer index, or null if out of bounds / scissor.
    fn validateAndIndex(self: *OptimizedBuffer, x: u32, y: u32) ?u32 {
        if (!self.isCellInBufferAndScissor(x, y)) return null;
        return self.coordsToIndex(x, y);
    }

    /// Write cell data at index and update link tracker.
    fn writeCellAndLinks(self: *OptimizedBuffer, index: u32, cell: Cell) void {
        const prev_link_id = ansi.TextAttributes.getLinkId(self.buffer.attributes[index]);
        const new_link_id = ansi.TextAttributes.getLinkId(cell.attributes);

        self.buffer.char[index] = cell.char;
        self.buffer.fg[index] = cell.fg;
        self.buffer.bg[index] = cell.bg;
        self.buffer.attributes[index] = cell.attributes;

        if (prev_link_id != 0 and prev_link_id != new_link_id) {
            self.link_tracker.removeCellRef(prev_link_id);
        }
        if (new_link_id != 0 and new_link_id != prev_link_id) {
            self.link_tracker.addCellRef(new_link_id);
        }
    }

    pub fn get(self: *const OptimizedBuffer, x: u32, y: u32) ?Cell {
        if (x >= self.width or y >= self.height) return null;

        const index = self.coordsToIndex(x, y);
        return .{
            .char = self.buffer.char[index],
            .fg = self.buffer.fg[index],
            .bg = self.buffer.bg[index],
            .attributes = self.buffer.attributes[index],
        };
    }

    pub fn getWidth(self: *const OptimizedBuffer) u32 {
        return self.width;
    }

    pub fn getHeight(self: *const OptimizedBuffer) u32 {
        return self.height;
    }

    pub fn setRespectAlpha(self: *OptimizedBuffer, respectAlpha: bool) void {
        self.respectAlpha = respectAlpha;
    }

    pub fn getRespectAlpha(self: *const OptimizedBuffer) bool {
        return self.respectAlpha;
    }

    pub fn setBlendBackdropColor(self: *OptimizedBuffer, color: ?RGBA) void {
        self.blendBackdropColor = color;
    }

    pub fn getBlendBackdropColor(self: *const OptimizedBuffer) ?RGBA {
        return self.blendBackdropColor;
    }

    pub fn getId(self: *const OptimizedBuffer) []const u8 {
        return self.id;
    }

    /// Calculate the real byte size of the character buffer including grapheme pool data
    pub fn getRealCharSize(self: *const OptimizedBuffer) u32 {
        const total_chars = self.width * self.height;
        const grapheme_count = self.grapheme_tracker.getGraphemeCellCount();
        const total_grapheme_bytes = self.grapheme_tracker.getTotalGraphemeBytes();

        const regular_char_bytes = (total_chars - grapheme_count) * @sizeOf(u32);
        return regular_char_bytes + total_grapheme_bytes;
    }

    pub fn writeResolvedChars(self: *const OptimizedBuffer, output_buffer: []u8, addLineBreaks: bool) BufferError!u32 {
        return self.storage.snapshot().writeResolvedChars(output_buffer, addLineBreaks);
    }

    pub fn blendCells(self: *const OptimizedBuffer, overlayCell: Cell, destCell: Cell) Cell {
        const hasBgAlpha = isRGBAWithAlpha(overlayCell.bg);
        const hasFgAlpha = isRGBAWithAlpha(overlayCell.fg);

        if (hasBgAlpha or hasFgAlpha) {
            const blendedBg = if (hasBgAlpha)
                blendColors(overlayCell.bg, destCell.bg, self.blendBackdropColor)
            else
                overlayCell.bg;
            const preserveChar = overlayCell.char == DEFAULT_SPACE_CHAR and destCell.char != 0 and
                destCell.char != DEFAULT_SPACE_CHAR;
            const finalChar = if (preserveChar) destCell.char else overlayCell.char;

            // A Kitty Unicode placeholder's foreground is its image id: a blended one shows no image.
            const finalFg = if (!preserveChar)
                (if (hasFgAlpha) blendColors(overlayCell.fg, blendedBg, self.blendBackdropColor) else overlayCell.fg)
            else if (hasBgAlpha and self.isKittyPlaceholder(destCell.char))
                destCell.fg
            else
                blendColors(overlayCell.bg, destCell.fg, self.blendBackdropColor);

            // When preserving char, preserve its base attributes but NOT its link
            // Links ALWAYS come from overlay, never from destination
            // Even if overlay has no link (link_id=0), it clears the destination's link
            const baseAttrs = if (preserveChar)
                ansi.TextAttributes.getBaseAttributes(destCell.attributes)
            else
                ansi.TextAttributes.getBaseAttributes(overlayCell.attributes);
            // Overlay link always wins - whether it's a real link or 0 (no link)
            const overlayLinkId = ansi.TextAttributes.getLinkId(overlayCell.attributes);
            const finalAttributes = ansi.TextAttributes.setLinkId(@as(u32, baseAttrs), overlayLinkId);

            return .{
                .char = finalChar,
                .fg = finalFg,
                .bg = blendedBg,
                .attributes = finalAttributes,
            };
        }

        return overlayCell;
    }

    fn isKittyPlaceholder(self: *const OptimizedBuffer, char: u32) bool {
        if (!gp.isGraphemeChar(char)) return char == 0x10eeee;
        return ansi.isKittyPlaceholder(self.pool.get(gp.graphemeIdFromChar(char)) catch return false);
    }

    inline fn opaqueCell(cell: Cell) Cell {
        return makeCell(
            cell.char,
            ansi.packRGBA8(ansi.red(cell.fg), ansi.green(cell.fg), ansi.blue(cell.fg), 255, ansi.getMeta(cell.fg)),
            ansi.packRGBA8(ansi.red(cell.bg), ansi.green(cell.bg), ansi.blue(cell.bg), 255, ansi.getMeta(cell.bg)),
            cell.attributes,
        );
    }

    inline fn cellSpanOverlapsImage(self: *const OptimizedBuffer, x: u32, y: u32, char: u32) bool {
        if (self.image_placements.items.len == 0 or y >= self.height) return false;

        const width = if (gp.isGraphemeChar(char)) gp.charRightExtent(char) + 1 else 1;
        var offset: u32 = 0;
        while (offset < width and x + offset < self.width) : (offset += 1) {
            if (gp.isImageChar(self.buffer.char[self.coordsToIndex(x + offset, y)])) return true;
        }
        return false;
    }

    inline fn cellSpanTailOverlapsImage(self: *const OptimizedBuffer, x: u32, y: u32, char: u32) bool {
        if (!gp.isGraphemeChar(char) or y >= self.height) return false;
        const width = gp.charRightExtent(char) + 1;
        var offset: u32 = 1;
        while (offset < width and x + offset < self.width) : (offset += 1) {
            if (gp.isImageChar(self.buffer.char[self.coordsToIndex(x + offset, y)])) return true;
        }
        return false;
    }

    inline fn rectOverlapsImagePlacement(self: *const OptimizedBuffer, x: i32, y: i32, width: u32, height: u32) bool {
        for (self.image_placements.items) |placement| {
            if (@as(i64, x) < @as(i64, placement.x) + placement.width and @as(i64, placement.x) < @as(i64, x) + width and
                @as(i64, y) < @as(i64, placement.y) + placement.height and @as(i64, placement.y) < @as(i64, y) + height)
            {
                return true;
            }
        }
        return false;
    }

    pub fn setCellWithAlphaBlending(
        self: *OptimizedBuffer,
        x: u32,
        y: u32,
        char: u32,
        fg: RGBA,
        bg: RGBA,
        attributes: u32,
    ) void {
        self.setCellWithAlphaBlendingCell(x, y, makeCell(char, fg, bg, attributes));
    }

    inline fn blendCellWithOpacity(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell, opacity: f32, dest_cell: ?Cell) void {
        const opacity_u8 = opacityToU8(opacity);
        const effective_cell = makeCell(
            cell.char,
            applyOpacity(cell.fg, opacity_u8),
            applyOpacity(cell.bg, opacity_u8),
            cell.attributes,
        );

        if (dest_cell) |dest| {
            const blended_cell = self.blendCells(effective_cell, dest);
            if (!self.grapheme_tracker.hasAny() and !self.link_tracker.hasAny() and !gp.isClusterChar(blended_cell.char)) {
                self.setRaw(x, y, blended_cell);
            } else {
                self.set(x, y, blended_cell);
            }
        } else {
            self.set(x, y, effective_cell);
        }
    }

    inline fn setCellWithAlphaBlendingCellWithoutImages(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        if (!self.isCellInBufferAndScissor(x, y)) return;
        const opacity = self.getCurrentOpacity();
        if (isFullyTransparent(opacity, cell.fg, cell.bg)) return;
        if (isFullyOpaque(opacity, cell.fg, cell.bg)) {
            self.set(x, y, cell);
            return;
        }
        self.blendCellWithOpacity(x, y, cell, opacity, self.get(x, y));
    }

    inline fn skipTransparentCellDraw(self: *const OptimizedBuffer, opacity: f32, fully_transparent: bool) bool {
        if (fully_transparent) {
            if (self.image_placements.items.len == 0) return true;
            if (opacity == 0.0) return true;
        }
        return false;
    }

    inline fn setVisibleCellWithAlphaBlending(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell, opacity: f32, fully_transparent: bool) void {
        if (!self.isCellInBufferAndScissor(x, y)) return;
        if (isFullyOpaque(opacity, cell.fg, cell.bg)) {
            self.set(x, y, cell);
            return;
        }

        const destCell = self.get(x, y);
        const first_cell_overlaps_image = if (destCell) |dest| gp.isImageChar(dest.char) else false;
        if (first_cell_overlaps_image or self.cellSpanTailOverlapsImage(x, y, cell.char)) {
            self.set(x, y, opaqueCell(cell));
            return;
        }
        if (fully_transparent) return;
        self.blendCellWithOpacity(x, y, cell, opacity, destCell);
    }

    fn setCellWithAlphaBlendingCell(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        const opacity = self.getCurrentOpacity();
        const fully_transparent = isFullyTransparent(opacity, cell.fg, cell.bg);
        if (self.skipTransparentCellDraw(opacity, fully_transparent)) return;
        self.setVisibleCellWithAlphaBlending(x, y, cell, opacity, fully_transparent);
    }

    pub fn setCellWithAlphaBlendingRaw(
        self: *OptimizedBuffer,
        x: u32,
        y: u32,
        char: u32,
        fg: RGBA,
        bg: RGBA,
        attributes: u32,
    ) void {
        self.setCellWithAlphaBlendingRawCell(x, y, makeCell(char, fg, bg, attributes));
    }

    fn setCellWithAlphaBlendingRawCell(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        if (!self.isCellInBufferAndScissor(x, y)) return;

        const opacity = self.getCurrentOpacity();
        if (opacity == 0.0) return;
        if (isFullyOpaque(opacity, cell.fg, cell.bg)) {
            assert(!gp.isGraphemeChar(cell.char));
            assert(!gp.isContinuationChar(cell.char));
            self.setRaw(x, y, cell);
            return;
        }

        if (isFullyTransparent(opacity, cell.fg, cell.bg)) return;

        const opacity_u8 = opacityToU8(opacity);
        const effectiveCell = makeCell(
            cell.char,
            applyOpacity(cell.fg, opacity_u8),
            applyOpacity(cell.bg, opacity_u8),
            cell.attributes,
        );

        if (self.get(x, y)) |dest| {
            const blendedCell = self.blendCells(effectiveCell, dest);
            assert(!gp.isGraphemeChar(blendedCell.char));
            assert(!gp.isContinuationChar(blendedCell.char));
            self.setRaw(x, y, blendedCell);
        } else {
            assert(!gp.isGraphemeChar(effectiveCell.char));
            assert(!gp.isContinuationChar(effectiveCell.char));
            self.setRaw(x, y, effectiveCell);
        }
    }

    inline fn setCellWithAlphaBlendingRawImageAware(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        if (self.get(x, y)) |dest| {
            if (gp.isImageChar(dest.char) and self.getCurrentOpacity() > 0.0) {
                self.setRaw(x, y, opaqueCell(cell));
                return;
            }
        }
        self.setCellWithAlphaBlendingRawCell(x, y, cell);
    }

    inline fn trySetTransparentTextCellFast(
        self: *OptimizedBuffer,
        index: u32,
        char: u32,
        fg: RGBA,
        attributes: u32,
    ) bool {
        // drawTextBuffer spends a lot of time in generic alpha blending when the
        // common case is really "opaque glyph over transparent bg". In that case
        // the result is just: keep the destination background, write fg/attrs,
        // and preserve an underlying visible glyph when the overlay char is a
        // transparent space. Links and graphemes stay on the slow path because
        // they need tracker maintenance that direct writes would skip.
        if (ansi.alpha(fg) != 255) return false;
        if (ansi.TextAttributes.getLinkId(attributes) != 0) return false;
        if (gp.isGraphemeChar(char) or gp.isContinuationChar(char)) return false;

        // The caller must clip the glyph before it calculates the index.
        assert(index < self.buffer.char.len);

        const dest_char = self.buffer.char[index];
        const dest_attributes = self.buffer.attributes[index];
        if (ansi.TextAttributes.getLinkId(dest_attributes) != 0) return false;
        if (gp.isGraphemeChar(dest_char) or gp.isContinuationChar(dest_char)) return false;
        if (self.image_placements.items.len != 0 and gp.isImageChar(dest_char)) return false;

        if (char == DEFAULT_SPACE_CHAR and dest_char != 0 and dest_char != DEFAULT_SPACE_CHAR and gp.encodedCharWidth(dest_char) == 1) {
            return true;
        }

        self.buffer.char[index] = char;
        self.buffer.fg[index] = fg;
        self.buffer.attributes[index] = attributes;
        return true;
    }

    pub inline fn drawChar(
        self: *OptimizedBuffer,
        char: u32,
        x: u32,
        y: u32,
        fg: RGBA,
        bg: RGBA,
        attributes: u32,
    ) void {
        const cell = makeCell(char, fg, bg, attributes);
        const opacity = self.getCurrentOpacity();
        const fully_transparent = isFullyTransparent(opacity, fg, bg);
        if (self.skipTransparentCellDraw(opacity, fully_transparent)) return;
        self.setVisibleCellWithAlphaBlending(x, y, cell, opacity, fully_transparent);
    }

    pub fn fillRect(
        self: *OptimizedBuffer,
        x: u32,
        y: u32,
        width: u32,
        height: u32,
        bg: RGBA,
    ) void {
        if (self.width == 0 or self.height == 0 or width == 0 or height == 0) return;
        if (x >= self.width or y >= self.height) return;

        if (!self.isRectInScissor(@intCast(x), @intCast(y), width, height)) return;

        const opacity = self.getCurrentOpacity();
        const fully_transparent = isFullyTransparent(opacity, ansi.rgbColor(0, 0, 0, 0), bg);
        if (fully_transparent and (opacity == 0.0 or self.image_placements.items.len == 0)) return;

        const startX = x;
        const startY = y;
        const maxEndX = if (x < self.width) self.width - 1 else 0;
        const maxEndY = if (y < self.height) self.height - 1 else 0;
        const requestedEndX = x + width - 1;
        const requestedEndY = y + height - 1;
        const endX = @min(maxEndX, requestedEndX);
        const endY = @min(maxEndY, requestedEndY);

        if (startX > endX or startY > endY) return;

        const clippedRect = self.clipRectToScissor(@intCast(startX), @intCast(startY), endX - startX + 1, endY - startY + 1) orelse return;
        const clippedStartX = @max(startX, @as(u32, @intCast(clippedRect.x)));
        const clippedStartY = @max(startY, @as(u32, @intCast(clippedRect.y)));
        const clippedEndX = @min(endX, @as(u32, @intCast(clippedRect.x + @as(i32, @intCast(clippedRect.width)) - 1)));
        const clippedEndY = @min(endY, @as(u32, @intCast(clippedRect.y + @as(i32, @intCast(clippedRect.height)) - 1)));

        if (fully_transparent) {
            const cell = makeCell(DEFAULT_SPACE_CHAR, ansi.rgbColor(255, 255, 255, 255), bg, 0);
            const clipped_area = @as(u64, clippedEndX - clippedStartX + 1) * (clippedEndY - clippedStartY + 1);
            var intersection_area: u64 = 0;
            for (self.image_placements.items) |placement| {
                const intersection_start_x = @max(@as(i64, clippedStartX), placement.x);
                const intersection_start_y = @max(@as(i64, clippedStartY), placement.y);
                const intersection_end_x = @min(@as(i64, clippedEndX) + 1, @as(i64, placement.x) + placement.width);
                const intersection_end_y = @min(@as(i64, clippedEndY) + 1, @as(i64, placement.y) + placement.height);
                if (intersection_start_x >= intersection_end_x or intersection_start_y >= intersection_end_y) continue;

                const width_u64: u64 = @intCast(intersection_end_x - intersection_start_x);
                const height_u64: u64 = @intCast(intersection_end_y - intersection_start_y);
                intersection_area = @min(clipped_area, intersection_area +| width_u64 *| height_u64);
            }
            if (intersection_area == 0) return;

            if (intersection_area >= clipped_area / 2 + clipped_area % 2) {
                var fill_y = clippedStartY;
                while (fill_y <= clippedEndY) : (fill_y += 1) {
                    var fill_x = clippedStartX;
                    while (fill_x <= clippedEndX) : (fill_x += 1) {
                        if (gp.isImageChar(self.buffer.char[self.coordsToIndex(fill_x, fill_y)])) self.setRaw(fill_x, fill_y, opaqueCell(cell));
                    }
                }
                return;
            }

            for (self.image_placements.items) |placement| {
                const intersection_start_x = @max(@as(i64, clippedStartX), placement.x);
                const intersection_start_y = @max(@as(i64, clippedStartY), placement.y);
                const intersection_end_x = @min(@as(i64, clippedEndX) + 1, @as(i64, placement.x) + placement.width);
                const intersection_end_y = @min(@as(i64, clippedEndY) + 1, @as(i64, placement.y) + placement.height);
                if (intersection_start_x >= intersection_end_x or intersection_start_y >= intersection_end_y) continue;

                var fill_y: u32 = @intCast(intersection_start_y);
                while (fill_y < intersection_end_y) : (fill_y += 1) {
                    var fill_x: u32 = @intCast(intersection_start_x);
                    while (fill_x < intersection_end_x) : (fill_x += 1) {
                        if (gp.isImageChar(self.buffer.char[self.coordsToIndex(fill_x, fill_y)])) self.setRaw(fill_x, fill_y, opaqueCell(cell));
                    }
                }
            }
            return;
        }

        const hasAlpha = isRGBAWithAlpha(bg) or opacity < 1.0;
        const graphemeAware = self.grapheme_tracker.hasAny();
        const linkAware = self.link_tracker.hasAny();

        if (graphemeAware or linkAware) {
            var fillY = clippedStartY;
            while (fillY <= clippedEndY) : (fillY += 1) {
                var fillX = clippedStartX;
                while (fillX <= clippedEndX) : (fillX += 1) {
                    self.setCellWithAlphaBlendingCell(
                        fillX,
                        fillY,
                        makeCell(DEFAULT_SPACE_CHAR, ansi.rgbColor(255, 255, 255, 255), bg, 0),
                    );
                }
            }
        } else if (hasAlpha) {
            // No grapheme/link bookkeeping is needed here, so the raw blend
            // path avoids the extra tracker work done by the generic setter.
            const image_aware = self.image_placements.items.len != 0;
            var fillY = clippedStartY;
            while (fillY <= clippedEndY) : (fillY += 1) {
                var fillX = clippedStartX;
                while (fillX <= clippedEndX) : (fillX += 1) {
                    const cell = makeCell(DEFAULT_SPACE_CHAR, ansi.rgbColor(255, 255, 255, 255), bg, 0);
                    if (image_aware) self.setCellWithAlphaBlendingRawImageAware(fillX, fillY, cell) else self.setCellWithAlphaBlendingRawCell(fillX, fillY, cell);
                }
            }
        } else {
            // For non-alpha (fully opaque) backgrounds with no graphemes or links, we can do direct filling
            var fillY = clippedStartY;
            while (fillY <= clippedEndY) : (fillY += 1) {
                const rowStartIndex = self.coordsToIndex(@intCast(clippedStartX), @intCast(fillY));
                const rowWidth = clippedEndX - clippedStartX + 1;

                const rowSliceChar = self.buffer.char[rowStartIndex .. rowStartIndex + rowWidth];
                const rowSliceFg = self.buffer.fg[rowStartIndex .. rowStartIndex + rowWidth];
                const rowSliceBg = self.buffer.bg[rowStartIndex .. rowStartIndex + rowWidth];
                const rowSliceAttrs = self.buffer.attributes[rowStartIndex .. rowStartIndex + rowWidth];

                fillU32(rowSliceChar, DEFAULT_SPACE_CHAR);
                @memset(rowSliceFg, ansi.rgbColor(255, 255, 255, 255));
                @memset(rowSliceBg, bg);
                fillU32(rowSliceAttrs, 0);
            }
        }
    }

    /// Fills the part of a rectangle at a signed position that is inside the buffer.
    pub fn fillRectClipped(
        self: *OptimizedBuffer,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        bg: RGBA,
    ) void {
        // i64 holds any i32 position plus any u32 extent.
        const start_x = @max(0, @as(i64, x));
        const start_y = @max(0, @as(i64, y));
        const end_x = @min(@as(i64, self.width), @as(i64, x) + width);
        const end_y = @min(@as(i64, self.height), @as(i64, y) + height);

        if (start_x >= end_x or start_y >= end_y) return;

        self.fillRect(
            @intCast(start_x),
            @intCast(start_y),
            @intCast(end_x - start_x),
            @intCast(end_y - start_y),
            bg,
        );
    }

    inline fn setTextCell(self: *OptimizedBuffer, x: u32, y: u32, cell: Cell) void {
        if (self.image_placements.items.len != 0 and self.cellSpanOverlapsImage(x, y, cell.char)) {
            self.set(x, y, opaqueCell(cell));
            return;
        }
        if (isRGBAWithAlpha(cell.bg)) {
            self.setCellWithAlphaBlendingCellWithoutImages(x, y, cell);
            return;
        }
        self.set(x, y, cell);
    }

    pub inline fn drawText(
        self: *OptimizedBuffer,
        text: []const u8,
        x: u32,
        y: u32,
        fg: RGBA,
        bg: ?RGBA,
        attributes: u32,
    ) BufferError!void {
        if (x >= self.width or y >= self.height) return;
        return self.drawTextClipped(text, @intCast(x), @intCast(y), fg, bg, attributes);
    }

    /// Draws the part of a text at a signed position that is inside the buffer.
    pub inline fn drawTextClipped(
        self: *OptimizedBuffer,
        text: []const u8,
        x: i32,
        y: i32,
        fg: RGBA,
        bg: ?RGBA,
        attributes: u32,
    ) BufferError!void {
        if (y < 0) return;
        const opacity = self.getCurrentOpacity();
        if (isFullyTransparent(opacity, fg, bg orelse ansi.rgbColor(0, 0, 0, 0)) and (opacity == 0.0 or self.image_placements.items.len == 0)) return;
        return self.drawVisibleText(text, x, @intCast(y), fg, bg, attributes);
    }

    /// Draw one row of UTF-8 with base style bits and packed color intent.
    /// Tabs retain drawText's two-cell expansion, and glyphs place as in TextRow. A signed
    /// position draws only the cells inside the buffer, with the same clipping as drawTextClipped.
    /// Reject oversized input, invalid UTF-8, and unqualified image resources.
    /// Rejection preserves cells and live references; prepared capacity may remain.
    pub fn drawTextChecked(
        self: *OptimizedBuffer,
        text: []const u8,
        x: i32,
        y: i32,
        fg: RGBA,
        bg: ?RGBA,
        attributes: u32,
    ) error{ InvalidUnicode, InvalidOptions, TextLimit, UnsupportedResource, OutOfMemory, TrackerLimit }!void {
        return self.drawTextFitted(text, x, y, fg, bg, attributes, .{});
    }

    /// drawTextChecked within fit.max_width cells from x (see TextFit).
    pub fn drawTextFitted(
        self: *OptimizedBuffer,
        text: []const u8,
        x: i32,
        y: i32,
        fg: RGBA,
        bg: ?RGBA,
        attributes: u32,
        fit: TextFit,
    ) error{ InvalidUnicode, InvalidOptions, TextLimit, UnsupportedResource, OutOfMemory, TrackerLimit }!void {
        assert(!fit.ellipsis or fit.max_width > 0);
        if (text.len > text_bytes_max) return error.TextLimit;
        try self.checkImageResources();
        if (attributes & ~ansi.TextAttributes.ATTRIBUTE_BASE_MASK != 0) return error.InvalidOptions;
        try validateColor(fg);
        if (bg) |background| try validateColor(background);
        try validateTextInput(text);
        if (y < 0 or x >= self.width or y >= self.height or text.len == 0) return;
        const row: u32 = @intCast(y);
        try self.checkDrawState();
        const opacity = self.getCurrentOpacity();
        if (self.skipTransparentCellDraw(opacity, isFullyTransparent(opacity, fg, bg orelse ansi.rgbColor(0, 0, 0, 0)))) return;
        // i64 holds any i32 position plus any u32 width.
        const end: i64 = if (fit.max_width == 0) self.width else @min(self.width, @as(i64, x) + fit.max_width);
        const ascii = utf8.isAsciiOnly(text);
        if (ascii and !(fit.ellipsis and text.len > fit.max_width)) {
            // Printable ASCII is one cell per byte and takes no pool or tracker capacity, so it
            // skips the copy and the prepared runs. The bytes left of column 0 are clipped.
            const clipped_byte_count: usize = if (x < 0) @min(text.len, @abs(x)) else 0;
            var column: u32 = @intCast(@max(x, 0));
            for (text[clipped_byte_count..]) |byte| {
                if (column >= end) break;
                self.setTextCell(column, row, makeCell(byte, fg, bg orelse self.get(column, row).?.bg, attributes));
                column += 1;
            }
            return;
        }

        var scratch_buffer: [4096]u8 = undefined;
        var scratch: std.heap.BufferFirstAllocator = .init(&scratch_buffer, self.allocator);
        const scratch_allocator = scratch.allocator();
        // Pool growth can move input borrowed from this same pool. The spare bytes hold an ellipsis.
        const storage = try scratch_allocator.alloc(u8, text.len + ellipsis_bytes.len);
        defer scratch_allocator.free(storage);
        @memcpy(storage[0..text.len], text);
        var input = storage[0..text.len];
        var clusters: std.ArrayListUnmanaged(utf8.RenderClusterInfo) = .empty;
        defer clusters.deinit(scratch_allocator);
        try utf8.findRenderClusterInfo(scratch_allocator, input, TextRow.tab_width, .hidden, ascii, self.width_method, &clusters);
        if (fit.ellipsis) {
            var measure: TextRow = .{ .target = self, .text = input, .clusters = clusters.items, .x = x, .y = y, .end = std.math.maxInt(i64) };
            const room = fit.max_width -| utf8.getWidthAt(ellipsis_bytes, 0, TextRow.tab_width, .hidden, self.width_method);
            if (measure.fitBytes(room, fit.max_width)) |kept| {
                // TextRow measures the ellipsis itself: metadata for the cut bytes no longer applies.
                var count: usize = 0;
                while (count < clusters.items.len and clusters.items[count].byte_start < kept) count += 1;
                clusters.shrinkRetainingCapacity(count);
                @memcpy(storage[kept..][0..ellipsis_bytes.len], ellipsis_bytes);
                input = storage[0 .. kept + ellipsis_bytes.len];
            }
        }

        const PreparedRun = struct { x: u32, char: u32, count: u32 };
        var runs: std.ArrayListUnmanaged(PreparedRun) = .empty;
        defer {
            for (runs.items) |run| {
                if (gp.isGraphemeChar(run.char)) self.pool.decref(gp.graphemeIdFromChar(run.char)) catch unreachable;
            }
            runs.deinit(scratch_allocator);
        }
        var grapheme_count: u32 = 0;
        var layout: TextRow = .{ .target = self, .text = input, .clusters = clusters.items, .x = x, .y = y, .end = end };
        while (layout.next()) |glyph| {
            try runs.ensureUnusedCapacity(scratch_allocator, 1);
            const encoded: u32 = if (glyph.blank) DEFAULT_SPACE_CHAR else if (glyph.bytes.len == 1) glyph.bytes[0] else encoded: {
                const id = try self.acquireGlyph(glyph.bytes);
                grapheme_count += 1;
                break :encoded gp.packGraphemeStart(id, glyph.width);
            };
            runs.appendAssumeCapacity(.{ .x = glyph.x, .char = encoded, .count = glyph.count });
        }
        if (runs.items.len == 0) return;
        // Runs go left to right without overlap, so each cell is written at most once.
        for (runs.items[0 .. runs.items.len - 1], runs.items[1..]) |previous, run| {
            const cells = if (gp.isGraphemeChar(previous.char)) gp.encodedCharWidth(previous.char) else previous.count;
            assert(previous.x + cells <= run.x);
        }
        try self.storage.ensureTrackerCapacity(
            @min(@as(u64, self.grapheme_tracker.getGraphemeCount()) + grapheme_count, @as(u64, self.buffer.char.len) + 1),
            self.link_tracker.getLinkCount(),
        );

        for (runs.items) |run| {
            const background = bg orelse self.get(run.x, row).?.bg;
            const cell = makeCell(run.char, fg, background, attributes);
            for (0..run.count) |offset| {
                const column = run.x + @as(u32, @intCast(offset));
                self.setTextCell(column, row, cell);
            }
        }
    }

    /// Draw one already-segmented grapheme with an authoritative terminal-cell width.
    pub fn drawGrapheme(
        self: *OptimizedBuffer,
        grapheme_bytes: []const u8,
        cell_width: u8,
        x: u32,
        y: u32,
        fg: RGBA,
        bg: RGBA,
        attributes: u32,
    ) BufferError!void {
        if (grapheme_bytes.len == 0 or cell_width == 0 or x >= self.width or y >= self.height) return;
        if (x + cell_width > self.width or cell_width > gp.glyph_width_max) return;
        for (0..cell_width) |offset| {
            if (!self.isPointInScissor(@intCast(x + offset), @intCast(y))) return;
        }

        var retained_gid: ?u32 = null;
        defer if (retained_gid) |gid| self.pool.decref(gid) catch unreachable;
        const encoded_char: u32 = if (grapheme_bytes.len == 1 and cell_width == 1 and grapheme_bytes[0] >= 32)
            grapheme_bytes[0]
        else blk: {
            const gid = self.pool.acquire(grapheme_bytes) catch return BufferError.OutOfMemory;
            retained_gid = gid;
            break :blk gp.packGraphemeStart(gid & gp.GRAPHEME_ID_MASK, cell_width);
        };
        self.set(x, y, makeCell(encoded_char, fg, bg, attributes));
    }

    /// Preserve the supplied cell width and raw-cell semantics after preparing pool ownership.
    /// A cluster that a cell cannot hold (see isPrintableGlyph) draws as spaces of that width.
    /// The caller validates retained image resources once before drawing its cells.
    pub fn drawGraphemeChecked(
        self: *OptimizedBuffer,
        grapheme_bytes: []const u8,
        cell_width: u8,
        x: u32,
        y: u32,
        fg: RGBA,
        bg: RGBA,
        attributes: u32,
    ) error{ InvalidUnicode, InvalidOptions, OutOfMemory, TrackerLimit }!void {
        if (attributes & ~ansi.TextAttributes.ATTRIBUTE_BASE_MASK != 0) return error.InvalidOptions;
        try validateColor(fg);
        try validateColor(bg);
        if (grapheme_bytes.len == 0 or cell_width == 0 or x >= self.width or y >= self.height) return;
        if (cell_width > self.width - x) return;
        try self.checkDrawState();
        for (0..cell_width) |offset| {
            if (!self.isPointInScissor(@intCast(x + offset), @intCast(y))) return;
        }
        if (!std.unicode.utf8ValidateSlice(grapheme_bytes)) return error.InvalidUnicode;
        if (!isPrintableGlyph(grapheme_bytes, cell_width)) {
            for (0..cell_width) |offset| {
                self.set(x + @as(u32, @intCast(offset)), y, makeCell(DEFAULT_SPACE_CHAR, fg, bg, attributes));
            }
            return;
        }
        if (grapheme_bytes.len == 1 and cell_width == 1) {
            self.set(x, y, makeCell(grapheme_bytes[0], fg, bg, attributes));
            return;
        }

        const id = try self.acquireGlyph(grapheme_bytes);
        defer self.pool.decref(id) catch unreachable;
        try self.storage.ensureTrackerCapacity(
            @as(u64, self.grapheme_tracker.getGraphemeCount()) + 1,
            self.link_tracker.getLinkCount(),
        );
        self.set(x, y, makeCell(gp.packGraphemeStart(id, cell_width), fg, bg, attributes));
    }

    fn drawVisibleText(
        self: *OptimizedBuffer,
        text: []const u8,
        x: i32,
        y: u32,
        fg: RGBA,
        bg: ?RGBA,
        attributes: u32,
    ) BufferError!void {
        if (x >= self.width or y >= self.height) return;
        if (text.len == 0) return;
        const explicit_colors_opaque = if (bg) |background|
            !isRGBAWithAlpha(fg) and !isRGBAWithAlpha(background)
        else
            false;

        const is_ascii_only = utf8.isAsciiOnly(text);
        if (explicit_colors_opaque and is_ascii_only) {
            const background = bg.?;
            // Each printable ASCII byte is one cell, so the bytes left of column 0 are clipped.
            const clipped_byte_count: usize = if (x < 0) @min(text.len, @abs(x)) else 0;
            var char_x: u32 = @intCast(@max(x, 0));
            for (text[clipped_byte_count..]) |byte| {
                if (char_x >= self.width) break;
                self.set(char_x, y, makeCell(byte, fg, background, attributes));
                char_x += 1;
            }
            return;
        }

        var clusters: std.ArrayListUnmanaged(utf8.RenderClusterInfo) = .empty;
        defer clusters.deinit(self.allocator);
        try utf8.findRenderClusterInfo(self.allocator, text, TextRow.tab_width, .hidden, is_ascii_only, self.width_method, &clusters);

        var layout: TextRow = .{ .target = self, .text = text, .clusters = clusters.items, .x = x, .y = @intCast(y), .end = self.width };
        while (layout.next()) |glyph| {
            const background = bg orelse self.get(glyph.x, y).?.bg;
            var retained_id: ?u32 = null;
            defer if (retained_id) |id| self.pool.decref(id) catch unreachable;
            const char: u32 = if (glyph.blank) DEFAULT_SPACE_CHAR else if (glyph.bytes.len == 1) glyph.bytes[0] else char: {
                const id = self.pool.acquire(glyph.bytes) catch return BufferError.OutOfMemory;
                retained_id = id;
                break :char gp.packGraphemeStart(id, glyph.width);
            };
            const cell = makeCell(char, fg, background, attributes);
            for (0..glyph.count) |offset| {
                const column = glyph.x + @as(u32, @intCast(offset));
                if (explicit_colors_opaque) self.set(column, y, cell) else self.setTextCell(column, y, cell);
            }
        }
    }

    pub fn drawFrameBuffer(self: *OptimizedBuffer, destX: i32, destY: i32, frameBuffer: *OptimizedBuffer, sourceX: ?u32, sourceY: ?u32, sourceWidth: ?u32, sourceHeight: ?u32) void {
        self.drawFrameBufferInternal(destX, destY, frameBuffer, sourceX, sourceY, sourceWidth, sourceHeight, false) catch unreachable;
    }

    pub fn drawFrameBufferChecked(self: *OptimizedBuffer, destX: i32, destY: i32, frameBuffer: *OptimizedBuffer, sourceX: ?u32, sourceY: ?u32, sourceWidth: ?u32, sourceHeight: ?u32) !void {
        try self.drawFrameBufferInternal(destX, destY, frameBuffer, sourceX, sourceY, sourceWidth, sourceHeight, true);
    }

    fn drawFrameBufferInternal(self: *OptimizedBuffer, destX: i32, destY: i32, frameBuffer: *OptimizedBuffer, sourceX: ?u32, sourceY: ?u32, sourceWidth: ?u32, sourceHeight: ?u32, checked: bool) !void {
        if (self.width == 0 or self.height == 0 or frameBuffer.width == 0 or frameBuffer.height == 0) return;

        const opacity = self.getCurrentOpacity();
        if (opacity == 0.0) return;

        const srcX = sourceX orelse 0;
        const srcY = sourceY orelse 0;
        const srcWidth = sourceWidth orelse frameBuffer.width;
        const srcHeight = sourceHeight orelse frameBuffer.height;

        if (srcX >= frameBuffer.width or srcY >= frameBuffer.height) return;
        if (srcWidth == 0 or srcHeight == 0) return;

        const clampedSrcWidth = @min(srcWidth, frameBuffer.width - srcX);
        const clampedSrcHeight = @min(srcHeight, frameBuffer.height - srcY);

        const startDestX = @max(0, destX);
        const startDestY = @max(0, destY);
        const endDestX = @min(@as(i32, @intCast(self.width)) - 1, destX + @as(i32, @intCast(clampedSrcWidth)) - 1);
        const endDestY = @min(@as(i32, @intCast(self.height)) - 1, destY + @as(i32, @intCast(clampedSrcHeight)) - 1);

        if (startDestX > endDestX or startDestY > endDestY) return;

        // Check if the destination rectangle intersects with the scissor rect
        const destWidth = @as(u32, @intCast(endDestX - startDestX + 1));
        const destHeight = @as(u32, @intCast(endDestY - startDestY + 1));
        if (!self.isRectInScissor(startDestX, startDestY, destWidth, destHeight)) return;

        const graphemeAware = self.grapheme_tracker.hasAny() or frameBuffer.grapheme_tracker.hasAny();
        const linkAware = self.link_tracker.hasAny() or frameBuffer.link_tracker.hasAny();
        const imageAware = self.image_placements.items.len != 0 or frameBuffer.image_placements.items.len != 0;

        // Calculate clipping once for both paths
        const clippedRect = self.clipRectToScissor(startDestX, startDestY, destWidth, destHeight) orelse return;
        const clippedStartX = @max(startDestX, clippedRect.x);
        const clippedStartY = @max(startDestY, clippedRect.y);
        const clippedEndX = @min(endDestX, @as(i32, @intCast(clippedRect.x + @as(i32, @intCast(clippedRect.width)) - 1)));
        const clippedEndY = @min(endDestY, @as(i32, @intCast(clippedRect.y + @as(i32, @intCast(clippedRect.height)) - 1)));

        if (opacity == 1.0 and !graphemeAware and !frameBuffer.respectAlpha and !linkAware and !imageAware) {
            // Fast path: direct memory copy
            const first_source_y = srcY + @as(u32, @intCast(clippedStartY - destY));
            const first_source_x = srcX + @as(u32, @intCast(clippedStartX - destX));
            const copy_width = @min(@as(u32, @intCast(clippedEndX - clippedStartX + 1)), frameBuffer.width - first_source_x);
            if (clippedStartX == 0 and first_source_x == 0 and copy_width == self.width and copy_width == frameBuffer.width) {
                const row_count: u32 = @intCast(clippedEndY - clippedStartY + 1);
                const cell_count = copy_width * row_count;
                const dest_start = self.coordsToIndex(0, @intCast(clippedStartY));
                const source_start = frameBuffer.coordsToIndex(0, first_source_y);
                @memcpy(self.buffer.char[dest_start .. dest_start + cell_count], frameBuffer.buffer.char[source_start .. source_start + cell_count]);
                @memcpy(self.buffer.fg[dest_start .. dest_start + cell_count], frameBuffer.buffer.fg[source_start .. source_start + cell_count]);
                @memcpy(self.buffer.bg[dest_start .. dest_start + cell_count], frameBuffer.buffer.bg[source_start .. source_start + cell_count]);
                @memcpy(self.buffer.attributes[dest_start .. dest_start + cell_count], frameBuffer.buffer.attributes[source_start .. source_start + cell_count]);
                return;
            }

            var dY = clippedStartY;

            while (dY <= clippedEndY) : (dY += 1) {
                const relativeDestY = dY - destY;
                const sY = srcY + @as(u32, @intCast(relativeDestY));

                if (sY >= frameBuffer.height) continue;

                const relativeDestX = clippedStartX - destX;
                const sX = srcX + @as(u32, @intCast(relativeDestX));

                if (sX >= frameBuffer.width) continue;

                const destRowStart = self.coordsToIndex(@intCast(clippedStartX), @intCast(dY));
                const srcRowStart = frameBuffer.coordsToIndex(sX, sY);
                const actualCopyWidth = @min(@as(u32, @intCast(clippedEndX - clippedStartX + 1)), frameBuffer.width - sX);

                @memcpy(self.buffer.char[destRowStart .. destRowStart + actualCopyWidth], frameBuffer.buffer.char[srcRowStart .. srcRowStart + actualCopyWidth]);
                @memcpy(self.buffer.fg[destRowStart .. destRowStart + actualCopyWidth], frameBuffer.buffer.fg[srcRowStart .. srcRowStart + actualCopyWidth]);
                @memcpy(self.buffer.bg[destRowStart .. destRowStart + actualCopyWidth], frameBuffer.buffer.bg[srcRowStart .. srcRowStart + actualCopyWidth]);
                @memcpy(self.buffer.attributes[destRowStart .. destRowStart + actualCopyWidth], frameBuffer.buffer.attributes[srcRowStart .. srcRowStart + actualCopyWidth]);
            }
            return;
        }

        const has_source_images = frameBuffer.image_placements.items.len != 0;
        if (checked and frameBuffer.image_placements.items.len > gp.IMAGE_ID_MASK - self.image_placements.items.len) return error.ObjectLimit;
        if (checked) {
            for (frameBuffer.image_placements.items) |placement| {
                if (placement.image.ref_count > math.maxInt(u32) - frameBuffer.image_placements.items.len) return error.ObjectLimit;
            }
        }
        var empty_image_id_map = [_]u32{0};
        const allocated_image_id_map = if (has_source_images)
            self.allocator.alloc(u32, frameBuffer.image_placements.items.len + 1) catch |err| if (checked) return err else null
        else
            null;
        const image_id_map = allocated_image_id_map orelse empty_image_id_map[0..];
        defer if (allocated_image_id_map) |allocated| self.allocator.free(allocated);
        @memset(image_id_map, 0);
        var can_copy_images = allocated_image_id_map != null;
        if (can_copy_images) {
            self.image_placements.ensureTotalCapacity(
                self.storage.resourceAllocator(),
                self.image_placements.items.len + frameBuffer.image_placements.items.len,
            ) catch |err| {
                if (checked) return err;
                can_copy_images = false;
            };
        }
        for (frameBuffer.image_placements.items, 1..) |placement, source_id| {
            if (!can_copy_images or self.image_placements.items.len >= gp.IMAGE_ID_MASK) break;
            const full_x = @as(i64, destX) + placement.x - srcX;
            const full_y = @as(i64, destY) + placement.y - srcY;
            const x0 = @max(full_x, clippedStartX);
            const y0 = @max(full_y, clippedStartY);
            const x1 = @min(full_x + @as(i32, @intCast(placement.width)), clippedEndX + 1);
            const y1 = @min(full_y + @as(i32, @intCast(placement.height)), clippedEndY + 1);
            if (x0 >= x1 or y0 >= y1) continue;
            const left: u32 = @intCast(x0 - full_x);
            const top: u32 = @intCast(y0 - full_y);
            const right: u32 = @intCast(x1 - full_x);
            const bottom: u32 = @intCast(y1 - full_y);
            const source_start_x = placement.source_x + @as(u32, @intCast((@as(u64, left) * placement.source_width) / placement.width));
            const source_start_y = placement.source_y + @as(u32, @intCast((@as(u64, top) * placement.source_height) / placement.height));
            const source_end_x = placement.source_x + @as(u32, @intCast((@as(u64, right) * placement.source_width + placement.width - 1) / placement.width));
            const source_end_y = placement.source_y + @as(u32, @intCast((@as(u64, bottom) * placement.source_height + placement.height - 1) / placement.height));
            const visible_width: u32 = @intCast(x1 - x0);
            const visible_height: u32 = @intCast(y1 - y0);
            self.image_placements.appendAssumeCapacity(.{
                .placement_id = @intCast(self.image_placements.items.len + 1),
                .image_handle = placement.image_handle,
                .image = placement.image,
                .x = @intCast(x0),
                .y = @intCast(y0),
                .width = visible_width,
                .height = visible_height,
                .pixel_width = if (placement.pixel_width == 0) 0 else @intCast((@as(u64, visible_width) * placement.pixel_width + placement.width - 1) / placement.width),
                .pixel_height = if (placement.pixel_height == 0) 0 else @intCast((@as(u64, visible_height) * placement.pixel_height + placement.height - 1) / placement.height),
                .source_x = source_start_x,
                .source_y = source_start_y,
                .source_width = source_end_x - source_start_x,
                .source_height = source_end_y - source_start_y,
                .opacity = @intCast(mulDiv255(placement.opacity, opacityToU8(self.getCurrentOpacity()))),
                .protocol = placement.protocol,
            });
            placement.image.retain();
            image_id_map[source_id] = @intCast(self.image_placements.items.len);
        }

        // A source without respectAlpha at full opacity is copied, as the fast path copies it,
        // so the target's other cells cannot change the result.
        const copies = opacity == 1.0 and !frameBuffer.respectAlpha and !imageAware;
        var dY = clippedStartY;
        while (dY <= clippedEndY) : (dY += 1) {
            var lastDrawnGraphemeId: ?u32 = null;

            var dX = clippedStartX;
            while (dX <= clippedEndX) : (dX += 1) {
                const relativeDestX = dX - destX;
                const relativeDestY = dY - destY;
                const sX = srcX + @as(u32, @intCast(relativeDestX));
                const sY = srcY + @as(u32, @intCast(relativeDestY));

                if (sX >= frameBuffer.width or sY >= frameBuffer.height) continue;

                const srcIndex = frameBuffer.coordsToIndex(sX, sY);
                if (srcIndex >= frameBuffer.buffer.char.len) continue;

                var srcChar = frameBuffer.buffer.char[srcIndex];
                if (gp.isImageChar(srcChar)) {
                    const source_id = gp.imageIdFromChar(srcChar);
                    if (source_id < image_id_map.len) {
                        const mapped_id = image_id_map[source_id];
                        srcChar = if (mapped_id != 0)
                            gp.packImageCell(mapped_id, gp.imageFallbackFromChar(srcChar))
                        else
                            quadrantChars[gp.imageFallbackFromChar(srcChar)];
                    } else {
                        srcChar = quadrantChars[gp.imageFallbackFromChar(srcChar)];
                    }
                }
                const srcFg = frameBuffer.buffer.fg[srcIndex];
                const srcBg = frameBuffer.buffer.bg[srcIndex];
                const srcAttr = frameBuffer.buffer.attributes[srcIndex];

                if (!copies and ansi.alpha(srcBg) == 0 and ansi.alpha(srcFg) == 0) {
                    if (gp.isImageChar(srcChar)) {
                        const current = self.get(@intCast(dX), @intCast(dY)) orelse continue;
                        self.set(@intCast(dX), @intCast(dY), makeCell(srcChar, current.fg, current.bg, current.attributes));
                    }
                    continue;
                }

                if (graphemeAware) {
                    if (gp.isContinuationChar(srcChar)) {
                        const graphemeId = srcChar & gp.GRAPHEME_ID_MASK;
                        if (graphemeId != lastDrawnGraphemeId) {
                            // We haven't drawn the start character for this grapheme (likely out of bounds to the left)
                            // Draw a space with the same attributes to fill the cell
                            self.copyOrBlendCell(copies, @intCast(dX), @intCast(dY), makeCell(DEFAULT_SPACE_CHAR, srcFg, srcBg, srcAttr));
                        }
                        continue;
                    }

                    if (gp.isGraphemeChar(srcChar)) {
                        if (gp.charRightExtent(srcChar) > @as(u32, @intCast(clippedEndX - dX))) {
                            // Partial spans become styled spaces, as at the left edge.
                            srcChar = DEFAULT_SPACE_CHAR;
                            lastDrawnGraphemeId = null;
                        } else {
                            lastDrawnGraphemeId = srcChar & gp.GRAPHEME_ID_MASK;
                        }
                    }

                    self.copyOrBlendCell(copies, @intCast(dX), @intCast(dY), makeCell(srcChar, srcFg, srcBg, srcAttr));
                    continue;
                }

                const cell = makeCell(srcChar, srcFg, srcBg, srcAttr);
                if (copies) {
                    self.set(@intCast(dX), @intCast(dY), cell);
                } else if (imageAware) {
                    self.setCellWithAlphaBlendingRawImageAware(@intCast(dX), @intCast(dY), cell);
                } else self.setCellWithAlphaBlendingRawCell(@intCast(dX), @intCast(dY), cell);
            }
        }
    }

    inline fn copyOrBlendCell(self: *OptimizedBuffer, copies: bool, x: u32, y: u32, cell: Cell) void {
        if (copies) self.set(x, y, cell) else self.setCellWithAlphaBlendingCell(x, y, cell);
    }

    /// Draw a TextBufferView to this OptimizedBuffer with selection support and optional syntax highlighting
    pub fn drawTextBuffer(
        self: *OptimizedBuffer,
        text_buffer_view: *TextBufferView,
        x: i32,
        y: i32,
    ) void {
        self.drawTextBufferInternal(TextBufferView, false, text_buffer_view, x, y, .{}) catch |err| {
            self.logger.warn("drawTextBuffer failed: {}", .{err});
        };
    }

    /// Errors can leave partial cells. The frame owner must clear or discard them.
    /// Every cell write has tracker capacity and a live glyph reference prepared.
    /// `selection_default` colors a selection per color where it has none of its own.
    pub fn drawTextBufferChecked(
        self: *OptimizedBuffer,
        text_buffer_view: *TextBufferView,
        x: i32,
        y: i32,
        selection_default: tbv.SelectionStyle,
    ) !void {
        return self.drawTextBufferInternal(TextBufferView, true, text_buffer_view, x, y, selection_default);
    }

    /// Internal implementation that accepts either TextBufferView or EditorView
    /// Both types must expose: getVirtualLines(), getViewport(), getCachedLineInfo(), getVirtualLineSpans(), getTextBuffer(), getSelection()
    fn drawTextBufferInternal(
        self: *OptimizedBuffer,
        comptime ViewType: type,
        comptime checked: bool,
        view: *ViewType,
        x: i32,
        y: i32,
        selection_default: tbv.SelectionStyle,
    ) !void {
        view.setDrawY(y);
        const opacity = self.getCurrentOpacity();
        if (opacity == 0.0) return;

        const virtual_lines = view.getVirtualLines();
        const layout_view = if (ViewType == TextBufferView) view else view.getTextBufferView();
        if (checked and (layout_view.virtual_lines_dirty or
            (layout_view.truncate and layout_view.viewport != null and !layout_view.truncation_applied)))
        {
            return error.OutOfMemory;
        }
        const viewport = view.getViewport();
        const text_buffer = view.getTextBuffer();
        const tab_indicator = view.getTabIndicator();
        const tab_indicator_color = view.getTabIndicatorColor();
        var indicator_bytes: [4]u8 = undefined;
        const indicator_length = if (tab_indicator) |scalar|
            std.unicode.utf8Encode(std.math.cast(u21, scalar) orelse return error.InvalidUnicode, &indicator_bytes) catch return error.InvalidUnicode
        else
            0;
        const indicator_width = if (indicator_length != 0)
            utf8.getGraphemeWidthAt(indicator_bytes[0..indicator_length], 0, text_buffer.tabWidth(), text_buffer.controlDisplay(), text_buffer.widthMethod())
        else
            0;
        const text_defaults = text_buffer.defaults();
        const PrefilledViewportBg = struct {
            bg: RGBA,
        };

        const prefilledViewportBg: ?PrefilledViewportBg = blk: {
            if (comptime ViewType != EditorView) break :blk null;
            const vp = viewport orelse break :blk null;
            const base_defaults = view.edit_buffer.getTextBuffer().defaults();
            const default_bg = base_defaults.bg orelse break :blk null;
            if (ansi.alpha(default_bg) == 0) break :blk null;
            self.fillRectClipped(x, y, vp.width, vp.height, default_bg);
            break :blk .{ .bg = default_bg };
        };

        if (virtual_lines.len == 0) return;

        const bufferBottomY = self.height;
        // Only lines on the buffer's and the scissor's rows can write a cell.
        const scissor = self.getCurrentScissorRect() orelse ClipRect{ .x = 0, .y = 0, .width = 0, .height = bufferBottomY };
        const rows_top: i64 = @max(0, scissor.y);
        const rows_bottom = @min(@as(i64, bufferBottomY), @as(i64, scissor.y) + scissor.height);
        const line_count: i64 = @intCast(virtual_lines.len);
        const firstVisibleLine: u32 = @intCast(std.math.clamp(rows_top - @as(i64, y), 0, line_count));
        const lastPossibleLine: u32 = @intCast(std.math.clamp(rows_bottom - @as(i64, y), 0, line_count));
        if (firstVisibleLine >= lastPossibleLine) return;
        if (builtin.is_test) self.test_text_lines += lastPossibleLine - firstVisibleLine;

        const horizontal_offset: u32 = if (viewport) |vp| vp.x else 0;
        const viewport_width: u32 = if (viewport) |vp| vp.width else std.math.maxInt(u32);

        var currentX = x;
        var currentY = y + @as(i32, @intCast(firstVisibleLine));
        const total_line_count = text_buffer.lineCount();

        const line_info = view.getCachedLineInfo();
        var selection = view.getSelection();
        if (selection) |*sel| {
            sel.bgColor = sel.bgColor orelse selection_default.bgColor;
            sel.fgColor = sel.fgColor orelse selection_default.fgColor;
        }
        var document_cell_offset: u32 = if (firstVisibleLine < line_info.line_start_cols.len)
            line_info.line_start_cols[firstVisibleLine]
        else
            0;

        for (virtual_lines[firstVisibleLine..lastPossibleLine], 0..) |vline, slice_idx| {
            if (currentY >= bufferBottomY) break;

            // When viewport is set, virtual_lines is a slice starting from viewport.y
            // But getVirtualLineSpans expects absolute indices, so we need to use the absolute index
            // slice_idx is relative to the slice (0, 1, 2...), we need to add viewport offset + firstVisibleLine
            const viewport_offset: u32 = if (viewport) |vp| vp.y else 0;
            const vline_idx = viewport_offset + firstVisibleLine + slice_idx;
            const align_pad: i32 = @intCast(view.getLineAlignmentPad(vline_idx, vline.width_cols));
            currentX = x + align_pad;
            var rendered_col_in_vline: u32 = 0;
            document_cell_offset = vline.document_cell_offset;
            // The glyph that this draw wrote just before the current cluster, if any.
            var mark_base: ?MarkBase = null;

            const vline_span_info = view.getVirtualLineSpans(vline_idx) catch |err| blk: {
                if (checked) return err;
                break :blk tbv.VirtualLineSpanInfo{ .spans = &.{}, .source_line = 0, .source_col_start = 0 };
            };
            const spans = vline_span_info.spans;
            const col_offset = vline_span_info.source_col_start;
            var lineFg = text_defaults.fg orelse ansi.rgbColor(255, 255, 255, 255);
            var lineBg = text_defaults.bg orelse ansi.rgbColor(0, 0, 0, 0);
            var lineAttributes = text_defaults.attributes orelse 0;
            const defaultFg = lineFg;
            const defaultBg = lineBg;
            const defaultAttributes = lineAttributes;

            // Spans run from column 0 with rising columns, so span k ends after column k and the one
            // that holds `start_col` has an index of at most `start_col`.
            const start_col = col_offset + horizontal_offset;
            var span_idx = lowerBound(spans[0..@min(spans.len, start_col)], "end_col_exclusive", start_col +| 1, .span_search_steps);

            var next_change_col: u32 = if (span_idx < spans.len)
                spans[span_idx].end_col_exclusive
            else
                std.math.maxInt(u32);

            // Apply the style at the starting position; spans cover every column from 0.
            if (span_idx < spans.len) {
                if (text_buffer.resolveSpan(spans[span_idx])) |resolved_style| {
                    if (resolved_style.fg) |fg| {
                        lineFg = fg;
                    }
                    if (resolved_style.bg) |bg| {
                        lineBg = bg;
                    }
                    lineAttributes |= resolved_style.attributes;
                }
            }

            for (vline.chunks.items) |vchunk| {
                const chunk = vchunk.chunk;
                const chunk_bytes = chunk.getBytes(text_buffer.memRegistry());
                const render_clusters = chunk.getRenderClusters(text_buffer.getAllocator(), text_buffer.memRegistry(), text_buffer.tabWidth(), text_buffer.controlDisplay(), text_buffer.widthMethod()) catch |err| {
                    if (checked) return err;
                    continue;
                };
                const line_col_offset = vline.document_cell_offset;

                // A glyph in the last column can still take marks that start this chunk.
                if (currentX >= @as(i32, @intCast(self.width)) and mark_base == null) {
                    document_cell_offset += vchunk.width_cols;
                    currentX += @intCast(vchunk.width_cols);
                    continue;
                }
                const col_end = vchunk.col_start_in_chunk + vchunk.width_cols;
                var col = vchunk.col_start_in_chunk;
                var byte_offset = vchunk.byte_start_in_chunk;
                const byte_end = vchunk.byte_start_in_chunk + vchunk.byte_len;

                // Cluster k starts at byte k or later, so the first one at `byte_offset` has an index of at most `byte_offset`.
                var special_idx = lowerBound(render_clusters[0..@min(render_clusters.len, byte_offset)], "byte_start", byte_offset, .cluster_scan_steps);

                // Left of the viewport nothing draws and marks have no base, so skip whole chunks by
                // width and resume at the last cluster that starts left of the viewport. The loop
                // below steps over printable ASCII at one cell per byte and skips each other unit.
                if (rendered_col_in_vline < horizontal_offset) {
                    if (horizontal_offset - rendered_col_in_vline >= vchunk.width_cols) {
                        text_work.add(.left_skip_steps, 1);
                        document_cell_offset += vchunk.width_cols;
                        rendered_col_in_vline += vchunk.width_cols;
                        continue;
                    }
                    const target_col = col + (horizontal_offset - rendered_col_in_vline);
                    const lo = special_idx + lowerBound(render_clusters[special_idx..], "col_start", target_col, .left_skip_steps);
                    if (lo > special_idx) {
                        byte_offset = render_clusters[lo - 1].byte_start;
                        col = render_clusters[lo - 1].col_start;
                        special_idx = lo - 1;
                    }
                    document_cell_offset += col - vchunk.col_start_in_chunk;
                    rendered_col_in_vline += col - vchunk.col_start_in_chunk;
                }

                while (byte_offset < byte_end) {
                    if (rendered_col_in_vline < horizontal_offset) {
                        const gap_end = if (special_idx < render_clusters.len) @min(render_clusters[special_idx].byte_start, byte_end) else byte_end;
                        const gap = chunk_bytes[byte_offset..][0..@min(gap_end -| byte_offset, horizontal_offset - rendered_col_in_vline)];
                        const ascii_len: u32 = if (chunk.isAsciiOnly()) @intCast(gap.len) else @intCast(utf8.printableAsciiPrefixLen(gap));
                        byte_offset += ascii_len;
                        col += ascii_len;
                        document_cell_offset += ascii_len;
                        rendered_col_in_vline += ascii_len;
                    }
                    const at_special = special_idx < render_clusters.len and render_clusters[special_idx].byte_start == byte_offset;

                    var grapheme_bytes: []const u8 = undefined;
                    var cluster_width_cols: u32 = undefined;
                    var ascii = false;

                    if (at_special) {
                        const g = render_clusters[special_idx];
                        if (g.byte_start + g.byte_len > byte_end) break;
                        grapheme_bytes = chunk_bytes[g.byte_start .. g.byte_start + g.byte_len];
                        cluster_width_cols = g.width_cols;
                        byte_offset = g.byte_start + g.byte_len;
                        special_idx += 1;
                    } else {
                        if (byte_offset >= byte_end or byte_offset >= chunk_bytes.len) break;
                        const cp_len = std.unicode.utf8ByteSequenceLength(chunk_bytes[byte_offset]) catch 1;
                        const next_byte_offset = @min(byte_offset + cp_len, byte_end);
                        grapheme_bytes = chunk_bytes[byte_offset..next_byte_offset];
                        // Sparse metadata omits printable ASCII and zero-width control characters.
                        // Printable ASCII is one cell under every width method.
                        ascii = isPrintableAscii(grapheme_bytes);
                        cluster_width_cols = if (ascii) 1 else utf8.getWidthAt(grapheme_bytes, 0, text_buffer.tabWidth(), text_buffer.controlDisplay(), text_buffer.widthMethod());
                        byte_offset = next_byte_offset;
                    }
                    // A combining mark joins the glyph before it, which passed the checks below; other
                    // zero-width clusters keep that glyph. Only a glyph that this iteration draws sets it again.
                    if (cluster_width_cols == 0) {
                        if (mark_base != null and utf8.isCombiningMark(grapheme_bytes)) {
                            mark_base = try self.attachCombiningMark(checked, grapheme_bytes, mark_base.?, @intCast(currentY), text_buffer.widthMethod());
                        }
                        continue;
                    }
                    mark_base = null;

                    if (rendered_col_in_vline + cluster_width_cols <= horizontal_offset) {
                        text_work.add(.left_skip_steps, 1);
                        document_cell_offset += cluster_width_cols;
                        rendered_col_in_vline += cluster_width_cols;
                        col += cluster_width_cols;
                        continue;
                    }
                    // Nothing drew before a cluster that the viewport's left edge cuts, so it starts
                    // left of the line's first column by its hidden part.
                    if (rendered_col_in_vline < horizontal_offset) currentX -= @intCast(horizontal_offset - rendered_col_in_vline);

                    if (rendered_col_in_vline >= horizontal_offset + viewport_width) {
                        document_cell_offset += (col_end - col);
                        break;
                    }

                    // A glyph occupies columns [currentX, currentX + cluster_width_cols).
                    // If this range ends at or before column 0, the glyph is left of the screen.
                    // Skip the glyph, but advance the counters to put the next glyph in the correct columns.
                    // This check permits wide glyphs that cross column 0.
                    // The cluster_width_cols > 1 check below discards these glyphs before they reach the unchecked fast-path index.
                    if (currentX + @as(i32, @intCast(cluster_width_cols)) <= 0) {
                        document_cell_offset += cluster_width_cols;
                        currentX += @as(i32, @intCast(cluster_width_cols));
                        rendered_col_in_vline += cluster_width_cols;
                        col += cluster_width_cols;
                        continue;
                    }

                    if (currentX >= @as(i32, @intCast(self.width))) {
                        document_cell_offset += (col_end - col);
                        break;
                    }

                    const is_tab = grapheme_bytes.len == 1 and grapheme_bytes[0] == '\t';
                    var is_blank = !ascii and !isPrintableGlyph(grapheme_bytes, cluster_width_cols);
                    if (!is_blank and cluster_width_cols == 1 and !self.isPointInScissor(currentX, currentY)) {
                        document_cell_offset += cluster_width_cols;
                        currentX += @as(i32, @intCast(cluster_width_cols));
                        rendered_col_in_vline += cluster_width_cols;
                        col += cluster_width_cols;
                        continue;
                    }

                    // A wide glyph that an edge cuts draws its visible cells as blanks in its style.
                    if (cluster_width_cols > 1 and !is_blank) {
                        is_blank = rendered_col_in_vline < horizontal_offset or
                            rendered_col_in_vline + cluster_width_cols > horizontal_offset + viewport_width or
                            currentX < 0 or currentX + @as(i32, @intCast(cluster_width_cols)) > @as(i32, @intCast(self.width));
                        for (0..cluster_width_cols) |span_offset| {
                            if (!self.isPointInScissor(currentX + @as(i32, @intCast(span_offset)), currentY)) is_blank = true;
                        }
                    }

                    var selection_offset = document_cell_offset;
                    if (vline.is_truncated and document_cell_offset >= line_col_offset) {
                        const ellipsis_width: u32 = 3;
                        const column_offset_in_line = document_cell_offset - line_col_offset;
                        if (column_offset_in_line >= vline.ellipsis_col and column_offset_in_line < vline.ellipsis_col + ellipsis_width) {
                            selection_offset = line_col_offset + vline.ellipsis_col;
                        } else if (column_offset_in_line >= vline.ellipsis_col + ellipsis_width) {
                            selection_offset = line_col_offset + vline.truncation_suffix_col_start +
                                (column_offset_in_line - vline.ellipsis_col - ellipsis_width);
                        } else {
                            selection_offset = line_col_offset + column_offset_in_line;
                        }
                    }

                    // Track the actual column position in the source line (including horizontal offset)
                    var source_col_pos = col_offset + rendered_col_in_vline;
                    if (vline.is_truncated) {
                        const ellipsis_width: u32 = 3;
                        const column_offset_in_line = document_cell_offset - line_col_offset;
                        if (column_offset_in_line >= vline.ellipsis_col and column_offset_in_line < vline.ellipsis_col + ellipsis_width) {
                            source_col_pos = std.math.maxInt(u32);
                        } else if (column_offset_in_line >= vline.ellipsis_col + ellipsis_width) {
                            source_col_pos = vline.truncation_suffix_col_start + (column_offset_in_line - vline.ellipsis_col - ellipsis_width);
                        }
                    }

                    while (source_col_pos >= next_change_col and span_idx + 1 < spans.len) {
                        span_idx += 1;
                        const new_span = spans[span_idx];

                        lineFg = defaultFg;
                        lineBg = defaultBg;
                        lineAttributes = defaultAttributes;

                        if (text_buffer.resolveSpan(new_span)) |resolved_style| {
                            if (resolved_style.fg) |fg| {
                                lineFg = fg;
                            }
                            if (resolved_style.bg) |bg| {
                                lineBg = bg;
                            }
                            lineAttributes |= resolved_style.attributes;
                        }

                        next_change_col = new_span.end_col_exclusive;
                    }

                    if (vline.is_truncated) {
                        const column_offset_in_line = document_cell_offset - line_col_offset;
                        const ellipsis_width: u32 = 3;
                        if (column_offset_in_line >= vline.ellipsis_col and column_offset_in_line < vline.ellipsis_col + ellipsis_width) {
                            lineFg = defaultFg;
                            lineBg = defaultBg;
                            lineAttributes = defaultAttributes;
                        } else if (column_offset_in_line >= vline.ellipsis_col + ellipsis_width) {
                            const suffix_col_pos = vline.truncation_suffix_col_start + (column_offset_in_line - vline.ellipsis_col - ellipsis_width);
                            if (spans.len == 0) {
                                lineFg = defaultFg;
                                lineBg = defaultBg;
                                lineAttributes = defaultAttributes;
                                next_change_col = std.math.maxInt(u32);
                            } else {
                                const suffix_span_idx = lowerBound(spans, "end_col_exclusive", suffix_col_pos +| 1, .span_search_steps);
                                if (suffix_span_idx < spans.len) {
                                    span_idx = suffix_span_idx;
                                }
                                const active_span = spans[span_idx];
                                lineFg = defaultFg;
                                lineBg = defaultBg;
                                lineAttributes = defaultAttributes;
                                if (text_buffer.resolveSpan(active_span)) |resolved_style| {
                                    if (resolved_style.fg) |fg| {
                                        lineFg = fg;
                                    }
                                    if (resolved_style.bg) |bg| {
                                        lineBg = bg;
                                    }
                                    lineAttributes |= resolved_style.attributes;
                                }
                                next_change_col = active_span.end_col_exclusive;
                            }
                        }
                    }

                    var finalFg = lineFg;
                    var finalBg = lineBg;
                    const finalAttributes = lineAttributes;

                    var cell_idx: u32 = 0;
                    while (cell_idx < cluster_width_cols) : (cell_idx += 1) {
                        if (selection) |sel| {
                            const isSelected = selection_offset + cell_idx >= sel.start and selection_offset + cell_idx < sel.end;
                            if (isSelected) {
                                if (sel.bgColor) |selBg| {
                                    finalBg = selBg;
                                    if (sel.fgColor) |selFg| {
                                        finalFg = selFg;
                                    }
                                } else {
                                    const temp = lineFg;
                                    finalFg = if (ansi.alpha(lineBg) > 0) lineBg else ansi.rgbColor(0, 0, 0, 255);
                                    finalBg = temp;
                                }
                                break;
                            }
                        }
                    }

                    var drawFg = finalFg;
                    var drawBg = finalBg;
                    const drawAttributes = finalAttributes;

                    if (drawAttributes & (1 << 5) != 0) {
                        const temp = drawFg;
                        drawFg = drawBg;
                        drawBg = temp;
                    }

                    if (prefilledViewportBg) |prefilledBg| {
                        if (rgbaEqual(drawBg, prefilledBg.bg)) {
                            drawBg[3] = drawBg[3] & 0xff00;
                        }
                    }

                    const link_id = ansi.TextAttributes.getLinkId(drawAttributes);
                    if (link_id != 0) {
                        // set() pins the link and then writes its cells, so leave a spare
                        // map entry even after the first insertion by its void tracker.
                        try self.storage.ensureTrackerCapacity(
                            self.grapheme_tracker.getGraphemeCount(),
                            @as(u64, self.link_tracker.getLinkCount()) + 2,
                        );
                        const refs = try self.link_pool.getRefcount(link_id);
                        if (refs >= math.maxInt(u32) - 1) return error.TrackerLimit;
                        self.link_pool.incref(link_id) catch |err| switch (err) {
                            error.RefcountOverflow => return error.TrackerLimit,
                            error.InvalidId, error.WrongGeneration => return err,
                            error.OutOfMemory, error.InvalidUrl => unreachable,
                        };
                    }
                    defer if (link_id != 0) self.link_pool.decref(link_id) catch unreachable;

                    if (is_blank) {
                        const useTransparentTextFastPath = opacity == 1.0 and ansi.alpha(drawBg) == 0;
                        // A control is a cluster of its own. Its notation is one printable glyph per cell.
                        const first_cp = utf8.decodeUtf8Unchecked(grapheme_bytes, 0).cp;
                        const is_notation = utf8.controlNotationWidth(first_cp) == cluster_width_cols;
                        var tab_col: u32 = 0;
                        while (tab_col < cluster_width_cols) : (tab_col += 1) {
                            if (rendered_col_in_vline + tab_col >= horizontal_offset + viewport_width) break;
                            const tab_x = currentX + @as(i32, @intCast(tab_col));
                            if (tab_x < 0 or rendered_col_in_vline + tab_col < horizontal_offset) continue;
                            if (tab_x >= @as(i32, @intCast(self.width))) break;
                            if (!self.isPointInScissor(tab_x, currentY)) continue;

                            var char: u32 = if (is_notation) utf8.controlNotationGlyph(first_cp, tab_col) else DEFAULT_SPACE_CHAR;
                            var fg = drawFg;
                            if (is_tab and tab_col == 0 and indicator_width > 0 and indicator_width <= cluster_width_cols and
                                @as(u64, rendered_col_in_vline) + indicator_width <= @as(u64, horizontal_offset) + viewport_width)
                            {
                                if (indicator_width == 1) {
                                    char = tab_indicator.?;
                                    fg = tab_indicator_color orelse drawFg;
                                } else if (indicator_width <= self.width - @as(u32, @intCast(tab_x))) {
                                    var visible = true;
                                    for (1..indicator_width) |offset| {
                                        if (!self.isPointInScissor(tab_x + @as(i32, @intCast(offset)), currentY)) visible = false;
                                    }
                                    if (visible) {
                                        _ = try self.drawTextBufferGrapheme(checked, indicator_bytes[0..indicator_length], indicator_width, @intCast(tab_x), @intCast(currentY), tab_indicator_color orelse drawFg, drawBg, drawAttributes);
                                        tab_col += indicator_width - 1;
                                        continue;
                                    }
                                }
                            }

                            if (useTransparentTextFastPath) {
                                const index = self.coordsToIndex(@intCast(tab_x), @intCast(currentY));
                                if (self.trySetTransparentTextCellFast(index, char, fg, drawAttributes)) {
                                    continue;
                                }
                            }

                            self.setCellWithAlphaBlendingCell(
                                @intCast(tab_x),
                                @intCast(currentY),
                                makeCell(char, fg, drawBg, drawAttributes),
                            );
                        }
                    } else if (ascii and opacity == 1.0 and ansi.alpha(drawBg) == 0 and
                        self.trySetTransparentTextCellFast(
                            self.coordsToIndex(@intCast(currentX), @intCast(currentY)),
                            grapheme_bytes[0],
                            drawFg,
                            drawAttributes,
                        ))
                    {
                        // Opaque ASCII over a transparent background needs no pool or blending work.
                        mark_base = .{ .x = @intCast(currentX), .char = grapheme_bytes[0] };
                    } else if (try self.drawTextBufferGrapheme(checked, grapheme_bytes, cluster_width_cols, @intCast(currentX), @intCast(currentY), drawFg, drawBg, drawAttributes)) |char| {
                        mark_base = .{ .x = @intCast(currentX), .char = char };
                    }

                    text_work.add(.clusters_drawn, 1);
                    document_cell_offset += cluster_width_cols;
                    currentX += @as(i32, @intCast(cluster_width_cols));
                    rendered_col_in_vline += cluster_width_cols;
                    col += cluster_width_cols;
                }
                // The ellipsis stands for dropped text, so the marks after it have no base glyph.
                if (chunk == &layout_view.ellipsis_chunk) mark_base = null;
            }

            const is_last_vline_of_logical_line = (slice_idx + 1 >= virtual_lines[firstVisibleLine..lastPossibleLine].len) or
                (virtual_lines[firstVisibleLine..lastPossibleLine][slice_idx + 1].source_line != vline.source_line);

            if (is_last_vline_of_logical_line) {
                const is_last_logical_line = vline.source_line + 1 >= total_line_count;
                if (!is_last_logical_line) {
                    document_cell_offset += 1;
                }
            }

            currentY += 1;
        }
    }

    /// Combines a zero-width mark with the glyph that this draw wrote just before it, as if both
    /// were one cluster. The cell keeps its colors, which already have opacity applied.
    /// Returns the combined glyph, or null when the cell does not hold that glyph or cannot
    /// hold the combination in the same cells (U+FE0F can widen a cluster beyond its layout).
    fn attachCombiningMark(self: *OptimizedBuffer, comptime checked: bool, mark: []const u8, base: MarkBase, y: u32, width_method: utf8.WidthMethod) !?MarkBase {
        const index = self.coordsToIndex(base.x, y);
        // A blended space keeps the glyph under it, which this draw did not write.
        if (self.buffer.char[index] != base.char) return null;
        var ascii: [1]u8 = undefined;
        const base_bytes: []const u8 = if (gp.isGraphemeChar(base.char))
            // The cell holds a tracker reference, so the pool entry is live.
            self.pool.get(gp.graphemeIdFromChar(base.char)) catch unreachable
        else bytes: {
            // Text views write only printable ASCII as a scalar cell.
            assert(base.char >= 0x20 and base.char < 0x7f);
            ascii[0] = @intCast(base.char);
            break :bytes &ascii;
        };
        var combined: [grapheme_bytes_max]u8 = undefined;
        if (base_bytes.len + mark.len > combined.len) return null;
        @memcpy(combined[0..base_bytes.len], base_bytes);
        @memcpy(combined[base_bytes.len..][0..mark.len], mark);
        if (utf8.getGraphemeWidthAt(combined[0 .. base_bytes.len + mark.len], 0, 1, .hidden, width_method) != gp.encodedCharWidth(base.char)) return null;
        const id = self.acquireGlyph(combined[0 .. base_bytes.len + mark.len]) catch |err| {
            if (checked) return err;
            self.logger.warn("Failed to allocate grapheme: {}", .{err});
            return null;
        };
        defer self.pool.decref(id) catch unreachable;
        try self.storage.ensureTrackerCapacity(
            @as(u64, self.grapheme_tracker.getGraphemeCount()) + 1,
            self.link_tracker.getLinkCount(),
        );
        const char = gp.packGraphemeStart(id, gp.encodedCharWidth(base.char));
        self.set(base.x, y, makeCell(char, self.buffer.fg[index], self.buffer.bg[index], self.buffer.attributes[index]));
        return .{ .x = base.x, .char = char };
    }

    /// Returns the cell character it drew, or null when it drew nothing.
    fn drawTextBufferGrapheme(self: *OptimizedBuffer, comptime checked: bool, bytes: []const u8, width: u32, x: u32, y: u32, fg: RGBA, bg: RGBA, attributes: u32) !?u32 {
        const opacity = self.getCurrentOpacity();
        if (self.skipTransparentCellDraw(opacity, isFullyTransparent(opacity, fg, bg))) return null;
        var encoded_char: u32 = 0;
        var retained_gid: ?u32 = null;
        defer if (retained_gid) |gid| self.pool.decref(gid) catch unreachable;
        if (bytes.len == 1 and width == 1 and bytes[0] >= 32) {
            encoded_char = @as(u32, bytes[0]);
        } else {
            const gid = self.acquireGlyph(bytes) catch |err| {
                if (checked) return err;
                self.logger.warn("Failed to allocate grapheme: {}", .{err});
                return null;
            };
            // Temporary reference reclaims glyphs discarded by blending.
            retained_gid = gid;
            try self.storage.ensureTrackerCapacity(
                @as(u64, self.grapheme_tracker.getGraphemeCount()) + 1,
                self.link_tracker.getLinkCount(),
            );
            encoded_char = gp.packGraphemeStart(gid & gp.GRAPHEME_ID_MASK, width);
        }
        // Opaque text on transparent backgrounds avoids generic per-cell blending.
        if (opacity == 1.0 and ansi.alpha(bg) == 0) {
            const index = self.coordsToIndex(x, y);
            if (self.trySetTransparentTextCellFast(index, encoded_char, fg, attributes)) return encoded_char;
        }
        self.setCellWithAlphaBlendingCell(x, y, makeCell(encoded_char, fg, bg, attributes));
        return encoded_char;
    }

    /// Draw an EditorView to this OptimizedBuffer
    /// EditorView wraps TextBufferView, so we just delegate to drawTextBufferInternal
    /// EditorView handles viewport management and returns only the visible lines
    pub fn drawEditorView(
        self: *OptimizedBuffer,
        editor_view: *EditorView,
        x: i32,
        y: i32,
    ) void {
        self.drawTextBufferInternal(EditorView, false, editor_view, x, y, .{}) catch |err| {
            self.logger.warn("drawEditorView failed: {}", .{err});
        };
    }

    pub fn drawEditorViewChecked(
        self: *OptimizedBuffer,
        editor_view: *EditorView,
        x: i32,
        y: i32,
        selection_default: tbv.SelectionStyle,
    ) !void {
        return self.drawTextBufferInternal(EditorView, true, editor_view, x, y, selection_default);
    }

    /// Draw a complete border grid in a single call.
    /// columnOffsets and rowOffsets include an extra trailing entry so that
    /// the range for column `i` is `[columnOffsets[i]+1 .. columnOffsets[i+1]-1]`.
    pub fn drawGrid(
        self: *OptimizedBuffer,
        borderChars: [*]const u32,
        borderFg: RGBA,
        borderBg: RGBA,
        columnOffsets: [*]const i32,
        columnCount: u32,
        rowOffsets: [*]const i32,
        rowCount: u32,
        drawInner: bool,
        drawOuter: bool,
    ) void {
        if (rowCount == 0 or columnCount == 0) return;
        if (!drawInner and !drawOuter) return;

        const opacity = self.getCurrentOpacity();
        if (self.skipTransparentCellDraw(opacity, isFullyTransparent(opacity, borderFg, borderBg))) return;
        const transparent_fast = opacity == 1.0 and ansi.alpha(borderBg) == 0 and gridBorderCharsSingleWidth(borderChars);

        const hChar = borderChars[@backingInt(BorderCharIndex.horizontal)];
        const vChar = borderChars[@backingInt(BorderCharIndex.vertical)];
        const bufWidth = self.width;
        const bufHeight = self.height;
        const bufWidthI32 = @as(i32, @intCast(bufWidth));
        const bufHeightI32 = @as(i32, @intCast(bufHeight));
        var first_visible_column: u32 = 0;
        while (first_visible_column <= columnCount and columnOffsets[first_visible_column] < 0) : (first_visible_column += 1) {}

        // Draw row-by-row: horizontal border line, then vertical borders for the row's content area
        var rowIdx: u32 = 0;
        while (rowIdx <= rowCount) : (rowIdx += 1) {
            const is_outer_row = rowIdx == 0 or rowIdx == rowCount;
            const should_draw_horizontal = if (is_outer_row) drawOuter else drawInner;
            const borderY = rowOffsets[rowIdx];
            if (borderY >= bufHeightI32) break;

            // --- horizontal border line: intersections + fills ---
            if (should_draw_horizontal and borderY >= 0) {
                var colBorderIdx: u32 = first_visible_column;
                while (colBorderIdx <= columnCount) : (colBorderIdx += 1) {
                    const is_outer_col = colBorderIdx == 0 or colBorderIdx == columnCount;
                    const should_draw_vertical = if (is_outer_col) drawOuter else drawInner;
                    if (!should_draw_vertical) continue;

                    const bx = columnOffsets[colBorderIdx];
                    if (bx >= bufWidthI32) break;
                    if (bx < 0) continue;

                    const has_up = rowIdx > 0 and should_draw_vertical;
                    const has_down = rowIdx < rowCount and should_draw_vertical;
                    const has_left = colBorderIdx > 0;
                    const has_right = colBorderIdx < columnCount;
                    const intersection = tableBorderIntersectionByConnections(borderChars, has_up, has_down, has_left, has_right);

                    self.setGridCell(transparent_fast, @intCast(bx), @intCast(borderY), intersection, borderFg, borderBg);
                }

                var colIdx: u32 = first_visible_column -| 1;
                while (colIdx < columnCount) : (colIdx += 1) {
                    const has_boundary_after = if (colIdx < columnCount - 1) drawInner else drawOuter;
                    const boundary_padding: i32 = if (has_boundary_after) 0 else 1;
                    const startX = @as(i64, columnOffsets[colIdx]) + 1;
                    const endX = @as(i64, columnOffsets[colIdx + 1]) + boundary_padding;

                    if (startX >= bufWidthI32) break;
                    if (endX <= 0) continue;

                    const clampedStart = @as(u32, @intCast(@max(@as(i32, 0), startX)));
                    const clampedEnd = @as(u32, @intCast(@min(bufWidthI32, endX)));

                    if (clampedStart < clampedEnd) {
                        const borderYU32 = @as(u32, @intCast(borderY));
                        for (clampedStart..clampedEnd) |x| {
                            self.setGridCell(transparent_fast, @intCast(x), borderYU32, hChar, borderFg, borderBg);
                        }
                    }
                }
            }

            if (rowIdx >= rowCount) break;

            // --- vertical borders for each content line in this row ---
            const has_row_boundary_after = if (rowIdx < rowCount - 1) drawInner else drawOuter;
            const row_boundary_padding: i32 = if (has_row_boundary_after) 0 else 1;
            const contentStartY = @max(0, @as(i64, borderY) + 1);
            const contentEndY = @as(i64, rowOffsets[rowIdx + 1]) + row_boundary_padding;
            var cy = contentStartY;
            while (cy < contentEndY and cy < bufHeightI32) : (cy += 1) {
                var colBorderIdx: u32 = first_visible_column;
                while (colBorderIdx <= columnCount) : (colBorderIdx += 1) {
                    const is_outer_col = colBorderIdx == 0 or colBorderIdx == columnCount;
                    const should_draw_vertical = if (is_outer_col) drawOuter else drawInner;
                    if (!should_draw_vertical) continue;

                    const bx = columnOffsets[colBorderIdx];
                    if (bx >= bufWidthI32) break;
                    if (bx < 0) continue;

                    self.setGridCell(transparent_fast, @intCast(bx), @intCast(cy), vChar, borderFg, borderBg);
                }
            }
        }
    }

    fn gridBorderCharsSingleWidth(borderChars: [*]const u32) bool {
        for (0..@typeInfo(BorderCharIndex).@"enum".field_names.len) |index| {
            const char = borderChars[index];
            if (char == 0 or !isSingleWidthBorderChar(char)) return false;
        }
        return true;
    }

    /// Opaque border glyphs over a transparent background keep the destination background,
    /// which is the result blending produces, so they skip the per-cell blend.
    inline fn setGridCell(self: *OptimizedBuffer, transparent_fast: bool, x: u32, y: u32, char: u32, fg: RGBA, bg: RGBA) void {
        if (transparent_fast and self.isPointInScissor(@intCast(x), @intCast(y)) and
            self.trySetTransparentTextCellFast(self.coordsToIndex(x, y), char, fg, 0))
        {
            return;
        }
        self.setCellWithAlphaBlending(x, y, char, fg, bg, 0);
    }

    fn tableBorderIntersectionByConnections(borderChars: [*]const u32, hasUp: bool, hasDown: bool, hasLeft: bool, hasRight: bool) u32 {
        if (hasUp and hasDown and hasLeft and hasRight) return borderChars[@backingInt(BorderCharIndex.cross)];

        if (!hasUp and hasDown and !hasLeft and hasRight) return borderChars[@backingInt(BorderCharIndex.topLeft)];
        if (!hasUp and hasDown and hasLeft and !hasRight) return borderChars[@backingInt(BorderCharIndex.topRight)];
        if (hasUp and !hasDown and !hasLeft and hasRight) return borderChars[@backingInt(BorderCharIndex.bottomLeft)];
        if (hasUp and !hasDown and hasLeft and !hasRight) return borderChars[@backingInt(BorderCharIndex.bottomRight)];

        if (hasUp and hasDown and !hasLeft and hasRight) return borderChars[@backingInt(BorderCharIndex.leftT)];
        if (hasUp and hasDown and hasLeft and !hasRight) return borderChars[@backingInt(BorderCharIndex.rightT)];
        if (!hasUp and hasDown and hasLeft and hasRight) return borderChars[@backingInt(BorderCharIndex.topT)];
        if (hasUp and !hasDown and hasLeft and hasRight) return borderChars[@backingInt(BorderCharIndex.bottomT)];

        if ((hasLeft or hasRight) and !hasUp and !hasDown) return borderChars[@backingInt(BorderCharIndex.horizontal)];
        if ((hasUp or hasDown) and !hasLeft and !hasRight) return borderChars[@backingInt(BorderCharIndex.vertical)];

        return borderChars[@backingInt(BorderCharIndex.cross)];
    }

    inline fn isSingleWidthBorderChar(char: u32) bool {
        if (char == 0) return true;
        if ((char >= 32 and char <= 126) or (char >= 0x2500 and char <= 0x257F)) return true;
        if (char > MAX_UNICODE_CODEPOINT) return false;
        return utf8.eastAsianWidth(@intCast(char)) == 1;
    }

    /// A border cell on the transparent fast path writes what blending writes: a space keeps
    /// the glyph below it. The fast path's preconditions rule out links, graphemes and image
    /// markers under the box, so only a space needs the target cell.
    inline fn setTransparentBorderCell(self: *OptimizedBuffer, x: u32, y: u32, char: u32, color: RGBA) void {
        const index = self.coordsToIndex(x, y);
        if (char != DEFAULT_SPACE_CHAR) {
            self.buffer.char[index] = char;
            self.buffer.fg[index] = color;
            self.buffer.attributes[index] = 0;
            return;
        }
        if (self.trySetTransparentTextCellFast(index, char, color, 0)) return;
        self.setCellWithAlphaBlendingCell(x, y, makeCell(char, color, ansi.rgbColor(0, 0, 0, 0), 0));
    }

    inline fn canUseTransparentBorderFastPath(
        self: *const OptimizedBuffer,
        borderChars: [*]const u32,
        borderColor: RGBA,
        backgroundColor: RGBA,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    ) bool {
        // When border glyphs are width-1, opaque, and tracker-free, drawing them
        // over a transparent background is just a direct char/fg/attrs write
        // while keeping the destination background unchanged.
        return self.getCurrentOpacity() == 1.0 and
            ansi.alpha(borderColor) == 255 and
            ansi.alpha(backgroundColor) == 0 and
            self.isPointInScissor(x, y) and
            self.isPointInScissor(x + @as(i32, @intCast(width)) - 1, y + @as(i32, @intCast(height)) - 1) and
            !self.grapheme_tracker.hasAny() and
            !self.link_tracker.hasAny() and
            isSingleWidthBorderChar(borderChars[@backingInt(BorderCharIndex.topLeft)]) and
            isSingleWidthBorderChar(borderChars[@backingInt(BorderCharIndex.topRight)]) and
            isSingleWidthBorderChar(borderChars[@backingInt(BorderCharIndex.bottomLeft)]) and
            isSingleWidthBorderChar(borderChars[@backingInt(BorderCharIndex.bottomRight)]) and
            isSingleWidthBorderChar(borderChars[@backingInt(BorderCharIndex.horizontal)]) and
            isSingleWidthBorderChar(borderChars[@backingInt(BorderCharIndex.vertical)]) and
            (self.image_placements.items.len == 0 or !self.rectOverlapsImagePlacement(x, y, width, height));
    }

    /// Draw a box with borders and optional fill
    pub inline fn drawBox(
        self: *OptimizedBuffer,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        borderChars: [*]const u32,
        borderSides: BorderSides,
        borderColor: RGBA,
        backgroundColor: RGBA,
        titleColor: RGBA,
        shouldFill: bool,
        title: ?[]const u8,
        titleAlignment: u8, // 0=left, 1=center, 2=right
        bottomTitle: ?[]const u8,
        bottomTitleAlignment: u8, // 0=left, 1=center, 2=right
    ) !void {
        return self.drawBoxInternal(false, x, y, width, height, borderChars, borderSides, borderColor, backgroundColor, titleColor, shouldFill, title, titleAlignment, bottomTitle, bottomTitleAlignment);
    }

    /// Scene titles use the checked text path; any failure invalidates the frame.
    pub fn drawBoxChecked(
        self: *OptimizedBuffer,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        borderChars: [*]const u32,
        borderSides: BorderSides,
        borderColor: RGBA,
        backgroundColor: RGBA,
        titleColor: RGBA,
        shouldFill: bool,
        title: ?[]const u8,
        titleAlignment: u8,
        bottomTitle: ?[]const u8,
        bottomTitleAlignment: u8,
    ) !void {
        // Box geometry uses i32 cell arithmetic, so the far edges must fit i32.
        if (width > math.maxInt(i32) or height > math.maxInt(i32) or
            @as(i64, x) + width > math.maxInt(i32) or @as(i64, y) + height > math.maxInt(i32)) return error.InvalidDimensions;
        return self.drawBoxInternal(true, x, y, width, height, borderChars, borderSides, borderColor, backgroundColor, titleColor, shouldFill, title, titleAlignment, bottomTitle, bottomTitleAlignment);
    }

    inline fn drawBoxInternal(
        self: *OptimizedBuffer,
        comptime checked_titles: bool,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        borderChars: [*]const u32,
        borderSides: BorderSides,
        borderColor: RGBA,
        backgroundColor: RGBA,
        titleColor: RGBA,
        shouldFill: bool,
        title: ?[]const u8,
        titleAlignment: u8,
        bottomTitle: ?[]const u8,
        bottomTitleAlignment: u8,
    ) !void {
        const opacity = self.getCurrentOpacity();

        const border_bg_transparent = isFullyTransparent(opacity, borderColor, backgroundColor);
        const has_title = title != null or bottomTitle != null;
        const title_visible = has_title and !isFullyTransparent(opacity, titleColor, backgroundColor);
        if (border_bg_transparent and !title_visible) {
            if (self.image_placements.items.len == 0) return;
            if (opacity == 0.0) return;
        }
        return self.drawVisibleBox(
            checked_titles,
            x,
            y,
            width,
            height,
            borderChars,
            borderSides,
            borderColor,
            backgroundColor,
            titleColor,
            shouldFill,
            title,
            titleAlignment,
            bottomTitle,
            bottomTitleAlignment,
            border_bg_transparent,
            title_visible,
            opacity,
        );
    }

    fn drawVisibleBox(
        self: *OptimizedBuffer,
        comptime checked_titles: bool,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        borderChars: [*]const u32,
        borderSides: BorderSides,
        borderColor: RGBA,
        backgroundColor: RGBA,
        titleColor: RGBA,
        shouldFill: bool,
        title: ?[]const u8,
        titleAlignment: u8,
        bottomTitle: ?[]const u8,
        bottomTitleAlignment: u8,
        border_bg_transparent: bool,
        title_visible: bool,
        opacity: f32,
    ) !void {
        const startX = @max(0, x);
        const startY = @max(0, y);
        const endX = @min(@as(i32, @intCast(self.width)) - 1, x + @as(i32, @intCast(width)) - 1);
        const endY = @min(@as(i32, @intCast(self.height)) - 1, y + @as(i32, @intCast(height)) - 1);

        if (startX > endX or startY > endY) return;

        const boxWidth = @as(u32, @intCast(endX - startX + 1));
        const boxHeight = @as(u32, @intCast(endY - startY + 1));
        if (!self.isRectInScissor(startX, startY, boxWidth, boxHeight)) return;
        if (border_bg_transparent and !title_visible and !self.rectOverlapsImagePlacement(startX, startY, boxWidth, boxHeight)) return;

        const isAtActualLeft = startX == x;
        const isAtActualRight = endX == x + @as(i32, @intCast(width)) - 1;
        const isAtActualTop = startY == y;
        const isAtActualBottom = endY == y + @as(i32, @intCast(height)) - 1;

        const titleLayout = self.computeBoxTitleLayout(title, borderSides.top, isAtActualTop, x, width, titleAlignment);
        const bottomTitleLayout = self.computeBoxTitleLayout(bottomTitle, borderSides.bottom, isAtActualBottom, x, width, bottomTitleAlignment);

        if (shouldFill) {
            if (!borderSides.top and !borderSides.right and !borderSides.bottom and !borderSides.left) {
                const fillWidth = @as(u32, @intCast(endX - startX + 1));
                const fillHeight = @as(u32, @intCast(endY - startY + 1));
                self.fillRect(@intCast(startX), @intCast(startY), fillWidth, fillHeight, backgroundColor);
            } else {
                const innerStartX = startX + if (borderSides.left and isAtActualLeft) @as(i32, 1) else @as(i32, 0);
                const innerStartY = startY + if (borderSides.top and isAtActualTop) @as(i32, 1) else @as(i32, 0);
                const innerEndX = endX - if (borderSides.right and isAtActualRight) @as(i32, 1) else @as(i32, 0);
                const innerEndY = endY - if (borderSides.bottom and isAtActualBottom) @as(i32, 1) else @as(i32, 0);

                if (innerEndX >= innerStartX and innerEndY >= innerStartY) {
                    const fillWidth = @as(u32, @intCast(innerEndX - innerStartX + 1));
                    const fillHeight = @as(u32, @intCast(innerEndY - innerStartY + 1));
                    self.fillRect(@intCast(innerStartX), @intCast(innerStartY), fillWidth, fillHeight, backgroundColor);
                }
            }
        }

        // Special cases for extending vertical borders
        const leftBorderOnly = borderSides.left and isAtActualLeft and !borderSides.top and !borderSides.bottom;
        const rightBorderOnly = borderSides.right and isAtActualRight and !borderSides.top and !borderSides.bottom;
        const bottomOnlyWithVerticals = borderSides.bottom and isAtActualBottom and !borderSides.top and (borderSides.left or borderSides.right);
        const topOnlyWithVerticals = borderSides.top and isAtActualTop and !borderSides.bottom and (borderSides.left or borderSides.right);

        const extendVerticalsToTop = leftBorderOnly or rightBorderOnly or bottomOnlyWithVerticals;
        const extendVerticalsToBottom = leftBorderOnly or rightBorderOnly or topOnlyWithVerticals;
        const useTransparentBorderFastPath = canUseTransparentBorderFastPath(self, borderChars, borderColor, backgroundColor, startX, startY, boxWidth, boxHeight);
        const useOpaqueBorderFastPath = isFullyOpaque(opacity, borderColor, backgroundColor);
        const image_aware = self.image_placements.items.len != 0;

        // Draw horizontal borders
        if (borderSides.top or borderSides.bottom) {
            // Draw top border
            if (borderSides.top and isAtActualTop) {
                var drawX = startX;
                while (drawX <= endX) : (drawX += 1) {
                    if (startY >= 0 and startY < @as(i32, @intCast(self.height))) {
                        if (titleLayout.shouldDraw and drawX >= titleLayout.startX and drawX <= titleLayout.endX) {
                            continue;
                        }

                        var char = borderChars[@backingInt(BorderCharIndex.horizontal)];

                        // Handle corners
                        if (drawX == startX and isAtActualLeft) {
                            char = if (borderSides.left) borderChars[@backingInt(BorderCharIndex.topLeft)] else borderChars[@backingInt(BorderCharIndex.horizontal)];
                        } else if (drawX == endX and isAtActualRight) {
                            char = if (borderSides.right) borderChars[@backingInt(BorderCharIndex.topRight)] else borderChars[@backingInt(BorderCharIndex.horizontal)];
                        }

                        if (useTransparentBorderFastPath) {
                            self.setTransparentBorderCell(@intCast(drawX), @intCast(startY), char, borderColor);
                        } else if (useOpaqueBorderFastPath) {
                            self.set(@intCast(drawX), @intCast(startY), makeCell(char, borderColor, backgroundColor, 0));
                        } else {
                            const cell = makeCell(char, borderColor, backgroundColor, 0);
                            if (image_aware)
                                self.setCellWithAlphaBlendingCell(@intCast(drawX), @intCast(startY), cell)
                            else
                                self.setCellWithAlphaBlendingCellWithoutImages(@intCast(drawX), @intCast(startY), cell);
                        }
                    }
                }
            }

            // Draw bottom border
            if (borderSides.bottom and isAtActualBottom) {
                var drawX = startX;
                while (drawX <= endX) : (drawX += 1) {
                    if (endY >= 0 and endY < @as(i32, @intCast(self.height))) {
                        if (bottomTitleLayout.shouldDraw and drawX >= bottomTitleLayout.startX and drawX <= bottomTitleLayout.endX) {
                            continue;
                        }

                        var char = borderChars[@backingInt(BorderCharIndex.horizontal)];

                        // Handle corners
                        if (drawX == startX and isAtActualLeft) {
                            char = if (borderSides.left) borderChars[@backingInt(BorderCharIndex.bottomLeft)] else borderChars[@backingInt(BorderCharIndex.horizontal)];
                        } else if (drawX == endX and isAtActualRight) {
                            char = if (borderSides.right) borderChars[@backingInt(BorderCharIndex.bottomRight)] else borderChars[@backingInt(BorderCharIndex.horizontal)];
                        }

                        if (useTransparentBorderFastPath) {
                            self.setTransparentBorderCell(@intCast(drawX), @intCast(endY), char, borderColor);
                        } else if (useOpaqueBorderFastPath) {
                            self.set(@intCast(drawX), @intCast(endY), makeCell(char, borderColor, backgroundColor, 0));
                        } else {
                            const cell = makeCell(char, borderColor, backgroundColor, 0);
                            if (image_aware)
                                self.setCellWithAlphaBlendingCell(@intCast(drawX), @intCast(endY), cell)
                            else
                                self.setCellWithAlphaBlendingCellWithoutImages(@intCast(drawX), @intCast(endY), cell);
                        }
                    }
                }
            }
        }

        // Draw vertical borders
        const verticalStartY = if (extendVerticalsToTop) startY else startY + if (borderSides.top and isAtActualTop) @as(i32, 1) else @as(i32, 0);
        const verticalEndY = if (extendVerticalsToBottom) endY else endY - if (borderSides.bottom and isAtActualBottom) @as(i32, 1) else @as(i32, 0);

        if (borderSides.left or borderSides.right) {
            var drawY = verticalStartY;
            while (drawY <= verticalEndY) : (drawY += 1) {
                // Left border
                if (borderSides.left and isAtActualLeft and startX >= 0 and startX < @as(i32, @intCast(self.width))) {
                    if (useTransparentBorderFastPath) {
                        self.setTransparentBorderCell(@intCast(startX), @intCast(drawY), borderChars[@backingInt(BorderCharIndex.vertical)], borderColor);
                    } else if (useOpaqueBorderFastPath) {
                        self.set(
                            @intCast(startX),
                            @intCast(drawY),
                            makeCell(borderChars[@backingInt(BorderCharIndex.vertical)], borderColor, backgroundColor, 0),
                        );
                    } else {
                        const cell = makeCell(borderChars[@backingInt(BorderCharIndex.vertical)], borderColor, backgroundColor, 0);
                        if (image_aware)
                            self.setCellWithAlphaBlendingCell(@intCast(startX), @intCast(drawY), cell)
                        else
                            self.setCellWithAlphaBlendingCellWithoutImages(@intCast(startX), @intCast(drawY), cell);
                    }
                }

                // Right border
                if (borderSides.right and isAtActualRight and endX >= 0 and endX < @as(i32, @intCast(self.width))) {
                    if (useTransparentBorderFastPath) {
                        self.setTransparentBorderCell(@intCast(endX), @intCast(drawY), borderChars[@backingInt(BorderCharIndex.vertical)], borderColor);
                    } else if (useOpaqueBorderFastPath) {
                        self.set(
                            @intCast(endX),
                            @intCast(drawY),
                            makeCell(borderChars[@backingInt(BorderCharIndex.vertical)], borderColor, backgroundColor, 0),
                        );
                    } else {
                        const cell = makeCell(borderChars[@backingInt(BorderCharIndex.vertical)], borderColor, backgroundColor, 0);
                        if (image_aware)
                            self.setCellWithAlphaBlendingCell(@intCast(endX), @intCast(drawY), cell)
                        else
                            self.setCellWithAlphaBlendingCellWithoutImages(@intCast(endX), @intCast(drawY), cell);
                    }
                }
            }
        }

        if (titleLayout.shouldDraw) {
            if (title) |titleText| {
                if (checked_titles) {
                    try self.drawTextChecked(titleText, titleLayout.startX, startY, titleColor, backgroundColor, 0);
                } else {
                    try self.drawTextClipped(titleText, titleLayout.startX, startY, titleColor, backgroundColor, 0);
                }
            }
        }

        if (bottomTitleLayout.shouldDraw) {
            if (bottomTitle) |titleText| {
                if (checked_titles) {
                    try self.drawTextChecked(titleText, bottomTitleLayout.startX, endY, titleColor, backgroundColor, 0);
                } else {
                    try self.drawTextClipped(titleText, bottomTitleLayout.startX, endY, titleColor, backgroundColor, 0);
                }
            }
        }
    }

    inline fn canUseTransparentSideBorderFastPath(
        self: *const OptimizedBuffer,
        border: *const BoxBorder,
        backgroundColor: RGBA,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    ) bool {
        // When border glyphs are width-1, opaque, and tracker-free, drawing them
        // over a transparent background is just a direct char/fg/attrs write
        // while keeping the destination background unchanged.
        return self.getCurrentOpacity() == 1.0 and
            border.alphaMin() == 255 and
            ansi.alpha(backgroundColor) == 0 and
            self.isPointInScissor(x, y) and
            self.isPointInScissor(x + @as(i32, @intCast(width)) - 1, y + @as(i32, @intCast(height)) - 1) and
            !self.grapheme_tracker.hasAny() and
            !self.link_tracker.hasAny() and
            border.singleWidth() and
            (self.image_placements.items.len == 0 or !self.rectOverlapsImagePlacement(x, y, width, height));
    }

    /// A scene box whose sides differ in glyph or color; titles have their own colors.
    pub fn drawBoxSidesChecked(
        self: *OptimizedBuffer,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        border: *const BoxBorder,
        borderSides: BorderSides,
        backgroundColor: RGBA,
        titleColors: [2]RGBA,
        shouldFill: bool,
        title: ?[]const u8,
        titleAlignment: u8,
        bottomTitle: ?[]const u8,
        bottomTitleAlignment: u8,
    ) !void {
        if (width > math.maxInt(i32) or height > math.maxInt(i32) or
            @as(i64, x) + width > math.maxInt(i32) or @as(i64, y) + height > math.maxInt(i32)) return error.InvalidDimensions;
        return self.drawBoxSidesInternal(true, x, y, width, height, border, borderSides, backgroundColor, titleColors, shouldFill, title, titleAlignment, bottomTitle, bottomTitleAlignment);
    }

    /// titleColors are the top and the bottom title's.
    inline fn drawBoxSidesInternal(
        self: *OptimizedBuffer,
        comptime checked_titles: bool,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        border: *const BoxBorder,
        borderSides: BorderSides,
        backgroundColor: RGBA,
        titleColors: [2]RGBA,
        shouldFill: bool,
        title: ?[]const u8,
        titleAlignment: u8,
        bottomTitle: ?[]const u8,
        bottomTitleAlignment: u8,
    ) !void {
        const opacity = self.getCurrentOpacity();

        const border_bg_transparent = opacity == 0.0 or (border.alphaMax() == 0 and ansi.alpha(backgroundColor) == 0);
        const title_visible = (title != null and !isFullyTransparent(opacity, titleColors[0], backgroundColor)) or
            (bottomTitle != null and !isFullyTransparent(opacity, titleColors[1], backgroundColor));
        if (border_bg_transparent and !title_visible) {
            if (self.image_placements.items.len == 0) return;
            if (opacity == 0.0) return;
        }
        return self.drawVisibleSideBox(
            checked_titles,
            x,
            y,
            width,
            height,
            border,
            borderSides,
            backgroundColor,
            titleColors,
            shouldFill,
            title,
            titleAlignment,
            bottomTitle,
            bottomTitleAlignment,
            border_bg_transparent,
            title_visible,
            opacity,
        );
    }

    fn drawVisibleSideBox(
        self: *OptimizedBuffer,
        comptime checked_titles: bool,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        border: *const BoxBorder,
        borderSides: BorderSides,
        backgroundColor: RGBA,
        titleColors: [2]RGBA,
        shouldFill: bool,
        title: ?[]const u8,
        titleAlignment: u8,
        bottomTitle: ?[]const u8,
        bottomTitleAlignment: u8,
        border_bg_transparent: bool,
        title_visible: bool,
        opacity: f32,
    ) !void {
        const startX = @max(0, x);
        const startY = @max(0, y);
        const endX = @min(@as(i32, @intCast(self.width)) - 1, x + @as(i32, @intCast(width)) - 1);
        const endY = @min(@as(i32, @intCast(self.height)) - 1, y + @as(i32, @intCast(height)) - 1);

        if (startX > endX or startY > endY) return;

        const boxWidth = @as(u32, @intCast(endX - startX + 1));
        const boxHeight = @as(u32, @intCast(endY - startY + 1));
        if (!self.isRectInScissor(startX, startY, boxWidth, boxHeight)) return;
        if (border_bg_transparent and !title_visible and !self.rectOverlapsImagePlacement(startX, startY, boxWidth, boxHeight)) return;

        const isAtActualLeft = startX == x;
        const isAtActualRight = endX == x + @as(i32, @intCast(width)) - 1;
        const isAtActualTop = startY == y;
        const isAtActualBottom = endY == y + @as(i32, @intCast(height)) - 1;

        const titleLayout = self.computeBoxTitleLayout(title, borderSides.top, isAtActualTop, x, width, titleAlignment);
        const bottomTitleLayout = self.computeBoxTitleLayout(bottomTitle, borderSides.bottom, isAtActualBottom, x, width, bottomTitleAlignment);

        if (shouldFill) {
            if (!borderSides.top and !borderSides.right and !borderSides.bottom and !borderSides.left) {
                const fillWidth = @as(u32, @intCast(endX - startX + 1));
                const fillHeight = @as(u32, @intCast(endY - startY + 1));
                self.fillRect(@intCast(startX), @intCast(startY), fillWidth, fillHeight, backgroundColor);
            } else {
                const innerStartX = startX + if (borderSides.left and isAtActualLeft) @as(i32, 1) else @as(i32, 0);
                const innerStartY = startY + if (borderSides.top and isAtActualTop) @as(i32, 1) else @as(i32, 0);
                const innerEndX = endX - if (borderSides.right and isAtActualRight) @as(i32, 1) else @as(i32, 0);
                const innerEndY = endY - if (borderSides.bottom and isAtActualBottom) @as(i32, 1) else @as(i32, 0);

                if (innerEndX >= innerStartX and innerEndY >= innerStartY) {
                    const fillWidth = @as(u32, @intCast(innerEndX - innerStartX + 1));
                    const fillHeight = @as(u32, @intCast(innerEndY - innerStartY + 1));
                    self.fillRect(@intCast(innerStartX), @intCast(innerStartY), fillWidth, fillHeight, backgroundColor);
                }
            }
        }

        // Special cases for extending vertical borders
        const leftBorderOnly = borderSides.left and isAtActualLeft and !borderSides.top and !borderSides.bottom;
        const rightBorderOnly = borderSides.right and isAtActualRight and !borderSides.top and !borderSides.bottom;
        const bottomOnlyWithVerticals = borderSides.bottom and isAtActualBottom and !borderSides.top and (borderSides.left or borderSides.right);
        const topOnlyWithVerticals = borderSides.top and isAtActualTop and !borderSides.bottom and (borderSides.left or borderSides.right);

        const extendVerticalsToTop = leftBorderOnly or rightBorderOnly or bottomOnlyWithVerticals;
        const extendVerticalsToBottom = leftBorderOnly or rightBorderOnly or topOnlyWithVerticals;
        const useTransparentBorderFastPath = canUseTransparentSideBorderFastPath(self, border, backgroundColor, startX, startY, boxWidth, boxHeight);
        const useOpaqueBorderFastPath = opacity == 1.0 and border.alphaMin() == 255 and !isRGBAWithAlpha(backgroundColor);
        const image_aware = self.image_placements.items.len != 0;

        // Draw horizontal borders
        if (borderSides.top or borderSides.bottom) {
            // Draw top border
            if (borderSides.top and isAtActualTop) {
                var drawX = startX;
                while (drawX <= endX) : (drawX += 1) {
                    if (startY >= 0 and startY < @as(i32, @intCast(self.height))) {
                        if (titleLayout.shouldDraw and drawX >= titleLayout.startX and drawX <= titleLayout.endX) {
                            continue;
                        }

                        var char = border.line(0);

                        // Handle corners
                        if (drawX == startX and isAtActualLeft) {
                            char = if (borderSides.left) border.corner(0) else border.line(0);
                        } else if (drawX == endX and isAtActualRight) {
                            char = if (borderSides.right) border.corner(1) else border.line(0);
                        }

                        if (useTransparentBorderFastPath) {
                            self.setTransparentBorderCell(@intCast(drawX), @intCast(startY), char, border.sideColor(0));
                        } else if (useOpaqueBorderFastPath) {
                            self.set(@intCast(drawX), @intCast(startY), makeCell(char, border.sideColor(0), backgroundColor, 0));
                        } else {
                            const cell = makeCell(char, border.sideColor(0), backgroundColor, 0);
                            if (image_aware)
                                self.setCellWithAlphaBlendingCell(@intCast(drawX), @intCast(startY), cell)
                            else
                                self.setCellWithAlphaBlendingCellWithoutImages(@intCast(drawX), @intCast(startY), cell);
                        }
                    }
                }
            }

            // Draw bottom border
            if (borderSides.bottom and isAtActualBottom) {
                var drawX = startX;
                while (drawX <= endX) : (drawX += 1) {
                    if (endY >= 0 and endY < @as(i32, @intCast(self.height))) {
                        if (bottomTitleLayout.shouldDraw and drawX >= bottomTitleLayout.startX and drawX <= bottomTitleLayout.endX) {
                            continue;
                        }

                        var char = border.line(2);

                        // Handle corners
                        if (drawX == startX and isAtActualLeft) {
                            char = if (borderSides.left) border.corner(2) else border.line(2);
                        } else if (drawX == endX and isAtActualRight) {
                            char = if (borderSides.right) border.corner(3) else border.line(2);
                        }

                        if (useTransparentBorderFastPath) {
                            self.setTransparentBorderCell(@intCast(drawX), @intCast(endY), char, border.sideColor(2));
                        } else if (useOpaqueBorderFastPath) {
                            self.set(@intCast(drawX), @intCast(endY), makeCell(char, border.sideColor(2), backgroundColor, 0));
                        } else {
                            const cell = makeCell(char, border.sideColor(2), backgroundColor, 0);
                            if (image_aware)
                                self.setCellWithAlphaBlendingCell(@intCast(drawX), @intCast(endY), cell)
                            else
                                self.setCellWithAlphaBlendingCellWithoutImages(@intCast(drawX), @intCast(endY), cell);
                        }
                    }
                }
            }
        }

        // Draw vertical borders
        const verticalStartY = if (extendVerticalsToTop) startY else startY + if (borderSides.top and isAtActualTop) @as(i32, 1) else @as(i32, 0);
        const verticalEndY = if (extendVerticalsToBottom) endY else endY - if (borderSides.bottom and isAtActualBottom) @as(i32, 1) else @as(i32, 0);

        if (borderSides.left or borderSides.right) {
            var drawY = verticalStartY;
            while (drawY <= verticalEndY) : (drawY += 1) {
                // Left border
                if (borderSides.left and isAtActualLeft and startX >= 0 and startX < @as(i32, @intCast(self.width))) {
                    if (useTransparentBorderFastPath) {
                        self.setTransparentBorderCell(@intCast(startX), @intCast(drawY), border.line(3), border.sideColor(3));
                    } else if (useOpaqueBorderFastPath) {
                        self.set(
                            @intCast(startX),
                            @intCast(drawY),
                            makeCell(border.line(3), border.sideColor(3), backgroundColor, 0),
                        );
                    } else {
                        const cell = makeCell(border.line(3), border.sideColor(3), backgroundColor, 0);
                        if (image_aware)
                            self.setCellWithAlphaBlendingCell(@intCast(startX), @intCast(drawY), cell)
                        else
                            self.setCellWithAlphaBlendingCellWithoutImages(@intCast(startX), @intCast(drawY), cell);
                    }
                }

                // Right border
                if (borderSides.right and isAtActualRight and endX >= 0 and endX < @as(i32, @intCast(self.width))) {
                    if (useTransparentBorderFastPath) {
                        self.setTransparentBorderCell(@intCast(endX), @intCast(drawY), border.line(1), border.sideColor(1));
                    } else if (useOpaqueBorderFastPath) {
                        self.set(
                            @intCast(endX),
                            @intCast(drawY),
                            makeCell(border.line(1), border.sideColor(1), backgroundColor, 0),
                        );
                    } else {
                        const cell = makeCell(border.line(1), border.sideColor(1), backgroundColor, 0);
                        if (image_aware)
                            self.setCellWithAlphaBlendingCell(@intCast(endX), @intCast(drawY), cell)
                        else
                            self.setCellWithAlphaBlendingCellWithoutImages(@intCast(endX), @intCast(drawY), cell);
                    }
                }
            }
        }

        if (titleLayout.shouldDraw) {
            if (title) |titleText| {
                if (checked_titles) {
                    try self.drawTextChecked(titleText, titleLayout.startX, startY, titleColors[0], backgroundColor, 0);
                } else {
                    try self.drawTextClipped(titleText, titleLayout.startX, startY, titleColors[0], backgroundColor, 0);
                }
            }
        }

        if (bottomTitleLayout.shouldDraw) {
            if (bottomTitle) |titleText| {
                if (checked_titles) {
                    try self.drawTextChecked(titleText, bottomTitleLayout.startX, endY, titleColors[1], backgroundColor, 0);
                } else {
                    try self.drawTextClipped(titleText, bottomTitleLayout.startX, endY, titleColors[1], backgroundColor, 0);
                }
            }
        }
    }

    fn computeBoxTitleLayout(
        self: *OptimizedBuffer,
        titleText: ?[]const u8,
        borderSide: bool,
        isAtActualSide: bool,
        boxX: i32,
        width: u32,
        alignment: u8,
    ) BoxTitleLayout {
        const text = titleText orelse return .{};

        if (text.len == 0 or !borderSide or !isAtActualSide) {
            return .{};
        }

        const is_ascii = utf8.isAsciiOnly(text);
        const titleLength = @as(i32, @intCast(utf8.calculateTextWidth(text, 2, .hidden, is_ascii, self.width_method)));
        const minTitleSpace = 4;

        if (@as(i32, @intCast(width)) < titleLength + minTitleSpace) {
            return .{};
        }

        const padding = 2;
        var titleX = boxX + padding;

        if (alignment == 1) {
            titleX = boxX + @divFloor(@as(i32, @intCast(width)) - titleLength, 2);
        } else if (alignment == 2) {
            titleX = boxX + @as(i32, @intCast(width)) - padding - titleLength;
        }
        assert(titleX >= boxX + padding);
        assert(titleX + titleLength < boxX + @as(i32, @intCast(width)));

        return .{
            .shouldDraw = true,
            .startX = titleX,
            .endX = titleX + titleLength - 1,
        };
    }

    pub fn drawImage(
        self: *OptimizedBuffer,
        image: *const native_image.Image,
        image_handle: u32,
        pos_x: i32,
        pos_y: i32,
        width: u32,
        height: u32,
        pixel_width: u32,
        pixel_height: u32,
        source_x: u32,
        source_y: u32,
        source_width: u32,
        source_height: u32,
        protocol: native_image.RenderProtocol,
    ) !bool {
        const opacity = opacityToU8(self.getCurrentOpacity());
        if (opacity == 0) return false;
        if (image.ref_count == math.maxInt(u32) or self.image_placements.items.len >= gp.IMAGE_ID_MASK) return error.ObjectLimit;
        if (width == 0 or height == 0 or source_width == 0 or source_height == 0 or
            source_x >= image.width() or source_y >= image.height() or source_width > image.width() - source_x or
            source_height > image.height() - source_y or
            self.width > std.math.maxInt(i32) or self.height > std.math.maxInt(i32)) return false;
        var clip_x0 = @max(@as(i64, pos_x), 0);
        var clip_y0 = @max(@as(i64, pos_y), 0);
        var clip_x1 = @min(@as(i64, pos_x) + width, self.width);
        var clip_y1 = @min(@as(i64, pos_y) + height, self.height);
        if (self.getCurrentScissorRect()) |scissor| {
            clip_x0 = @max(clip_x0, scissor.x);
            clip_y0 = @max(clip_y0, scissor.y);
            clip_x1 = @min(clip_x1, @as(i64, scissor.x) + scissor.width);
            clip_y1 = @min(clip_y1, @as(i64, scissor.y) + scissor.height);
        }
        if (clip_x0 >= clip_x1 or clip_y0 >= clip_y1) return false;

        const left: u32 = @intCast(clip_x0 - @as(i64, pos_x));
        const top: u32 = @intCast(clip_y0 - @as(i64, pos_y));
        const right: u32 = @intCast(clip_x1 - @as(i64, pos_x));
        const bottom: u32 = @intCast(clip_y1 - @as(i64, pos_y));
        const clipped_source_x = source_x + @as(u32, @intCast((@as(u64, left) * source_width) / width));
        const clipped_source_y = source_y + @as(u32, @intCast((@as(u64, top) * source_height) / height));
        const source_end_x = source_x + @as(u32, @intCast((@as(u64, right) * source_width + width - 1) / width));
        const source_end_y = source_y + @as(u32, @intCast((@as(u64, bottom) * source_height + height - 1) / height));
        const clipped_width: u32 = @intCast(clip_x1 - clip_x0);
        const clipped_height: u32 = @intCast(clip_y1 - clip_y0);
        const clipped_pixel_width = if (pixel_width == 0) 0 else @as(u32, @intCast((@as(u64, clipped_width) * pixel_width + width - 1) / width));
        const clipped_pixel_height = if (pixel_height == 0) 0 else @as(u32, @intCast((@as(u64, clipped_height) * pixel_height + height - 1) / height));
        const placement_id: u32 = @intCast(self.image_placements.items.len + 1);
        try self.image_placements.append(self.storage.resourceAllocator(), .{
            .placement_id = placement_id,
            .image_handle = image_handle,
            .image = @constCast(image),
            .x = @intCast(clip_x0),
            .y = @intCast(clip_y0),
            .width = clipped_width,
            .height = clipped_height,
            .pixel_width = clipped_pixel_width,
            .pixel_height = clipped_pixel_height,
            .source_x = clipped_source_x,
            .source_y = clipped_source_y,
            .source_width = source_end_x - clipped_source_x,
            .source_height = source_end_y - clipped_source_y,
            .opacity = opacity,
            .protocol = protocol,
        });
        @constCast(image).retain();

        var cell_y: u32 = 0;
        while (cell_y < clipped_height) : (cell_y += 1) {
            const dest_y: u32 = @intCast(clip_y0 + cell_y);
            var cell_x: u32 = 0;
            while (cell_x < clipped_width) : (cell_x += 1) {
                const dest_x: u32 = @intCast(clip_x0 + cell_x);
                const current = self.get(dest_x, dest_y) orelse continue;
                self.set(dest_x, dest_y, makeCell(gp.packImageCell(placement_id, 0), current.fg, current.bg, current.attributes));
            }
        }
        return true;
    }

    pub fn materializeImageFallback(self: *OptimizedBuffer, placement_id: u32) !void {
        if (placement_id == 0 or placement_id > self.image_placements.items.len) return;
        const placement = self.image_placements.items[placement_id - 1];
        const image_pixels = try placement.image.ensurePixels();
        var cell_y: u32 = 0;
        while (cell_y < placement.height) : (cell_y += 1) {
            const dest_y: u32 = @intCast(placement.y + @as(i32, @intCast(cell_y)));
            var cell_x: u32 = 0;
            while (cell_x < placement.width) : (cell_x += 1) {
                const dest_x: u32 = @intCast(placement.x + @as(i32, @intCast(cell_x)));
                const current = self.get(dest_x, dest_y) orelse continue;
                if (!gp.isImageChar(current.char)) continue;
                const current_placement_id = gp.imageIdFromChar(current.char);
                if (current_placement_id < placement_id) continue;

                var pixels: [4]RGBA = undefined;
                inline for (0..4) |quadrant| {
                    const sample_x = cell_x * 2 + @as(u32, @intCast(quadrant & 1));
                    const sample_y = cell_y * 2 + @as(u32, @intCast(quadrant >> 1));
                    const sx = placement.source_x + @min(placement.source_width - 1, @as(u32, @intCast((@as(u64, sample_x) * placement.source_width) / (@as(u64, placement.width) * 2))));
                    const sy = placement.source_y + @min(placement.source_height - 1, @as(u32, @intCast((@as(u64, sample_y) * placement.source_height) / (@as(u64, placement.height) * 2))));
                    const offset = (@as(usize, sy) * placement.image.width() + sx) * 4;
                    pixels[quadrant] = ansi.rgbColor(
                        image_pixels[offset],
                        image_pixels[offset + 1],
                        image_pixels[offset + 2],
                        image_pixels[offset + 3],
                    );
                }
                const rendered = renderQuadrantBlock(pixels);
                const fallback = makeCell(
                    if (current_placement_id == placement_id)
                        gp.packImageCell(placement_id, quadrantIndex(rendered.char))
                    else
                        current.char,
                    rendered.fg,
                    rendered.bg,
                    if (current_placement_id == placement_id) 0 else current.attributes,
                );
                if (placement.opacity == 255 and !isRGBAWithAlpha(fallback.fg) and !isRGBAWithAlpha(fallback.bg)) {
                    self.setRaw(dest_x, dest_y, fallback);
                } else {
                    const effective = makeCell(
                        fallback.char,
                        applyOpacity(fallback.fg, placement.opacity),
                        applyOpacity(fallback.bg, placement.opacity),
                        fallback.attributes,
                    );
                    self.setRaw(dest_x, dest_y, self.blendCells(effective, current));
                }
            }
        }
    }

    pub fn materializeImageFallbacks(self: *OptimizedBuffer) !void {
        if (self.image_placements.items.len == 0) return;
        for (1..self.image_placements.items.len + 1) |placement_id| {
            try self.materializeImageFallback(@intCast(placement_id));
        }
        for (self.buffer.char) |*char| {
            if (gp.isImageChar(char.*)) char.* = quadrantChars[gp.imageFallbackFromChar(char.*)];
        }
        self.clearImagePlacements();
    }

    pub fn checkImageResources(self: *const OptimizedBuffer) error{UnsupportedResource}!void {
        for (self.image_placements.items) |placement| {
            if (self.owner_context_id == 0 or placement.image.owner_context_id != self.owner_context_id) return error.UnsupportedResource;
        }
    }

    fn checkPixelDraw(self: *const OptimizedBuffer) !void {
        try self.checkImageResources();
        try self.checkDrawState();
    }

    /// Checked draws use i32 cell arithmetic, so the target and its scissor end must fit i32.
    fn checkDrawState(self: *const OptimizedBuffer) error{InvalidOptions}!void {
        if (self.width > math.maxInt(i32) or self.height > math.maxInt(i32)) return error.InvalidOptions;
        if (self.getCurrentScissorRect()) |clip| {
            if (clip.width > math.maxInt(i32) or clip.height > math.maxInt(i32) or
                @as(i64, clip.x) + clip.width > math.maxInt(i32) or
                @as(i64, clip.y) + clip.height > math.maxInt(i32)) return error.InvalidOptions;
        }
        const opacity = self.getCurrentOpacity();
        if (!math.isFinite(opacity) or opacity < 0 or opacity > 1) return error.InvalidOptions;
    }

    /// Takes a temporary pool reference for a glyph that a cell will hold. The caller releases
    /// it after the cell write, so the destination tracker can still take its first reference.
    fn acquireGlyph(self: *OptimizedBuffer, bytes: []const u8) error{ OutOfMemory, TrackerLimit }!u32 {
        // Callers draw a cluster over grapheme_bytes_max as blank cells instead.
        assert(bytes.len <= grapheme_bytes_max);
        const id = self.pool.acquire(bytes) catch |err| return switch (err) {
            error.OutOfMemory => error.OutOfMemory,
            error.RefcountOverflow => error.TrackerLimit,
            error.GraphemeTooLong, error.InvalidId, error.WrongGeneration => unreachable,
        };
        if ((self.pool.getRefcount(id) catch unreachable) == math.maxInt(u32)) {
            self.pool.decref(id) catch unreachable;
            return error.TrackerLimit;
        }
        return id;
    }

    pub fn drawSuperSampleBufferChecked(self: *OptimizedBuffer, x: i32, y: i32, pixels: []const u8, format: u8, stride: u32) !void {
        try self.checkPixelDraw();
        try self.drawSuperSampleBufferInternal(x, y, pixels, format, stride);
    }

    /// Draw a buffer of pixel data using super sampling (2x2 pixels per character cell)
    /// alignedBytesPerRow: The number of bytes per row in the pixelData buffer, considering alignment/padding.
    pub fn drawSuperSampleBuffer(
        self: *OptimizedBuffer,
        posX: i32,
        posY: i32,
        pixelData: [*]const u8,
        len: usize,
        format: u8, // 0: bgra8unorm, 1: rgba8unorm
        alignedBytesPerRow: u32,
    ) void {
        self.drawSuperSampleBufferInternal(posX, posY, pixelData[0..len], format, alignedBytesPerRow) catch {};
    }

    fn drawSuperSampleBufferInternal(self: *OptimizedBuffer, posX: i32, posY: i32, pixels: []const u8, format: u8, alignedBytesPerRow: u32) !void {
        if (format > 1 or alignedBytesPerRow == 0 or alignedBytesPerRow % 4 != 0) return error.InvalidOptions;
        if (pixels.len % alignedBytesPerRow != 0) return error.InvalidOptions;
        const bytesPerPixel = 4;
        const isBGRA = (format == 0);
        const sourceWidth = alignedBytesPerRow / bytesPerPixel;
        // Each cell samples 2x2 source pixels. Draw only the source cells inside the buffer.
        const source_cells_x: i64 = (sourceWidth + 1) / 2;
        const source_cells_y: i64 = @intCast((pixels.len / alignedBytesPerRow + 1) / 2);
        const start_x: u32 = @intCast(@max(0, posX));
        const start_y: u32 = @intCast(@max(0, posY));
        const end_x = @min(@as(i64, self.width), @as(i64, posX) + source_cells_x);
        const end_y = @min(@as(i64, self.height), @as(i64, posY) + source_cells_y);

        var y_cell = start_y;
        while (y_cell < end_y) : (y_cell += 1) {
            var x_cell = start_x;
            while (x_cell < end_x) : (x_cell += 1) {
                if (!self.isPointInScissor(@intCast(x_cell), @intCast(y_cell))) {
                    continue;
                }

                const renderX: usize = @intCast((@as(i64, x_cell) - posX) * 2);
                const renderY: usize = @intCast((@as(i64, y_cell) - posY) * 2);

                const tlIndex: usize = @intCast(renderY * alignedBytesPerRow + renderX * bytesPerPixel);
                const trIndex: usize = tlIndex + bytesPerPixel;
                const blIndex: usize = @intCast((renderY + 1) * alignedBytesPerRow + renderX * bytesPerPixel);
                const brIndex: usize = blIndex + bytesPerPixel;

                const missing = ansi.rgbColor(255, 0, 255, 0);
                const pixelsRgba = [4]RGBA{
                    getPixelColor(tlIndex, pixels.ptr, pixels.len, isBGRA),
                    if (renderX + 1 < sourceWidth) getPixelColor(trIndex, pixels.ptr, pixels.len, isBGRA) else missing,
                    getPixelColor(blIndex, pixels.ptr, pixels.len, isBGRA),
                    if (renderX + 1 < sourceWidth) getPixelColor(brIndex, pixels.ptr, pixels.len, isBGRA) else missing,
                };

                const cellResult = renderQuadrantBlock(pixelsRgba);

                self.setCellWithAlphaBlending(
                    x_cell,
                    y_cell,
                    cellResult.char,
                    cellResult.fg,
                    cellResult.bg,
                    0,
                );
            }
        }
    }

    /// Validates visible cells before writing. The borrowed input may be unaligned.
    pub fn drawPackedBufferChecked(self: *OptimizedBuffer, data: []const u8, x: i32, y: i32, width: u32, height: u32) !void {
        try self.checkPixelDraw();
        try self.drawPackedBufferInternal(true, data, x, y, width, height);
    }

    /// Draw a buffer of pixel data using pre-computed super sample results from compute shader
    /// data contains an array of CellResult structs (48 bytes each)
    /// Each CellResult: bg(16) + fg(16) + char(4) + padding1(4) + padding2(4) + padding3(4) = 48 bytes
    pub fn drawPackedBuffer(
        self: *OptimizedBuffer,
        data: [*]const u8,
        dataLen: usize,
        posX: i32,
        posY: i32,
        terminalWidthCells: u32,
        terminalHeightCells: u32,
    ) void {
        self.drawPackedBufferInternal(false, data[0..dataLen], posX, posY, terminalWidthCells, terminalHeightCells) catch {};
    }

    fn drawPackedBufferInternal(self: *OptimizedBuffer, comptime checked: bool, data: []const u8, posX: i32, posY: i32, terminalWidthCells: u32, terminalHeightCells: u32) !void {
        const cellResultSize = 48;
        const required = math.mul(u64, @as(u64, terminalWidthCells) * terminalHeightCells, cellResultSize) catch return error.InvalidDimensions;
        if (data.len < required or data.len % cellResultSize != 0) return error.InvalidOptions;
        // Skip the source cells left of or above the buffer.
        const skip_x: u32 = @intCast(@min(terminalWidthCells, @max(0, -@as(i64, posX))));
        const skip_y: u32 = @intCast(@min(terminalHeightCells, @max(0, -@as(i64, posY))));
        const start_x: u32 = @intCast(@max(0, posX));
        const start_y: u32 = @intCast(@max(0, posY));
        if (start_x >= self.width or start_y >= self.height) return;
        const width = @min(terminalWidthCells - skip_x, self.width - start_x);
        const height = @min(terminalHeightCells - skip_y, self.height - start_y);
        inline for (0..(if (checked) 2 else 1)) |pass| {
            for (0..height) |y| {
                for (0..width) |x| {
                    const cellX = start_x + @as(u32, @intCast(x));
                    const cellY = start_y + @as(u32, @intCast(y));
                    if (!self.isPointInScissor(@intCast(cellX), @intCast(cellY))) continue;
                    const offset = ((skip_y + y) * terminalWidthCells + skip_x + x) * cellResultSize;
                    const colors = @as(*align(1) const [8]f32, @ptrCast(data.ptr + offset));
                    if (checked and pass == 0) {
                        for (colors) |channel| if (!math.isFinite(channel)) return error.InvalidOptions;
                        continue;
                    }
                    const bg = ansi.rgbaFromFloats(colors[0], colors[1], colors[2], colors[3]);
                    const fg = ansi.rgbaFromFloats(colors[4], colors[5], colors[6], colors[7]);
                    var char = @as(*align(1) const u32, @ptrCast(data.ptr + offset + 32)).*;
                    if (!utf8.isScalar(char) or char == 0) {
                        char = DEFAULT_SPACE_CHAR;
                    } else if (char < 32 or (char > 126 and char < 0x2580) or !isSingleWidthBorderChar(char)) {
                        char = BLOCK_CHAR;
                    }
                    self.setCellWithAlphaBlending(cellX, cellY, char, fg, bg, 0);
                }
            }
        }
    }

    fn getGrayscaleChar(intensity: f32) u32 {
        if (intensity < 0.01) return ' ';
        const clamped = @min(@max(intensity, 0.0), 1.0);
        const index: usize = @intFromFloat(clamped * @as(f32, @floatFromInt(GRAYSCALE_CHARS.len - 1)));
        return GRAYSCALE_CHARS[index];
    }

    pub fn drawGrayscaleBuffer(
        self: *OptimizedBuffer,
        posX: i32,
        posY: i32,
        intensities: [*]const f32,
        srcWidth: u32,
        srcHeight: u32,
        fgColor: ?RGBA,
        bgColor: ?RGBA,
    ) void {
        self.drawGrayscaleBufferInternal(false, false, posX, posY, intensities, srcWidth, srcHeight, fgColor, bgColor) catch {};
    }

    pub fn drawGrayscaleBufferSupersampled(
        self: *OptimizedBuffer,
        posX: i32,
        posY: i32,
        intensities: [*]const f32,
        srcWidth: u32,
        srcHeight: u32,
        fgColor: ?RGBA,
        bgColor: ?RGBA,
    ) void {
        self.drawGrayscaleBufferInternal(false, true, posX, posY, intensities, srcWidth, srcHeight, fgColor, bgColor) catch {};
    }

    /// Only visible samples are inspected; invalid input rejects before any writes.
    pub fn drawGrayscaleBufferChecked(self: *OptimizedBuffer, posX: i32, posY: i32, intensities: []align(1) const f32, srcWidth: u32, srcHeight: u32, fgColor: ?RGBA, bgColor: ?RGBA, supersampled: bool) !void {
        try self.checkPixelDraw();
        const count = math.mul(u32, srcWidth, srcHeight) catch return error.InvalidDimensions;
        if (intensities.len < count) return error.InvalidOptions;
        if (fgColor) |fg| try validateColor(fg);
        if (bgColor) |bg| try validateColor(bg);
        try self.drawGrayscaleBufferInternal(true, supersampled, posX, posY, intensities.ptr, srcWidth, srcHeight, fgColor, bgColor);
    }

    fn drawGrayscaleBufferInternal(self: *OptimizedBuffer, comptime checked: bool, supersampled: bool, posX: i32, posY: i32, intensities: [*]align(1) const f32, srcWidth: u32, srcHeight: u32, fgColor: ?RGBA, bgColor: ?RGBA) !void {
        _ = math.mul(u32, srcWidth, srcHeight) catch return error.InvalidDimensions;
        const bg = bgColor orelse ansi.rgbColor(0, 0, 0, 0);
        const scale: u32 = if (supersampled) 2 else 1;
        const termWidth = srcWidth / scale;
        const termHeight = srcHeight / scale;

        if (termWidth == 0 or termHeight == 0) return;
        if (posX >= @as(i32, @intCast(self.width)) or posY >= @as(i32, @intCast(self.height))) return;

        const startX: u32 = if (posX < 0) @abs(posX) else 0;
        const startY: u32 = if (posY < 0) @abs(posY) else 0;

        const destStartX: u32 = if (posX < 0) 0 else @intCast(posX);
        const destStartY: u32 = if (posY < 0) 0 else @intCast(posY);

        if (startX >= termWidth or startY >= termHeight) return;

        const visibleWidth = @min(termWidth - startX, self.width - destStartX);
        const visibleHeight = @min(termHeight - startY, self.height - destStartY);

        if (visibleWidth == 0 or visibleHeight == 0) return;

        const baseFg = fgColor orelse ansi.rgbColor(255, 255, 255, 255);

        const graphemeAware = self.grapheme_tracker.hasAny();
        const linkAware = self.link_tracker.hasAny();
        const imageAware = self.image_placements.items.len != 0;
        inline for (0..(if (checked) 2 else 1)) |pass| {
            for (0..visibleHeight) |y| {
                for (0..visibleWidth) |x| {
                    const destX = destStartX + @as(u32, @intCast(x));
                    const destY = destStartY + @as(u32, @intCast(y));
                    if (!self.isPointInScissor(@intCast(destX), @intCast(destY))) continue;
                    const index = ((startY + y) * srcWidth + startX + x) * scale;
                    const samples = if (supersampled)
                        [4]f32{ intensities[index], intensities[index + 1], intensities[index + srcWidth], intensities[index + srcWidth + 1] }
                    else
                        @as([4]f32, @splat(intensities[index]));
                    var finite = true;
                    for (samples) |value| finite = finite and math.isFinite(value);
                    if (!finite) {
                        if (checked) return error.InvalidOptions;
                        continue;
                    }
                    if (checked and pass == 0) continue;
                    var intensity = samples[0];
                    if (supersampled) {
                        intensity = (samples[0] + samples[1] + samples[2] + samples[3]) / 4;
                        if (!math.isFinite(intensity)) intensity = samples[0] / 4 + samples[1] / 4 + samples[2] / 4 + samples[3] / 4;
                    }
                    if (intensity < 0.01) continue;
                    const char = getGrayscaleChar(intensity);
                    const gray = math.clamp(intensity, 0.0, 1.0);
                    const fg = applyOpacity(baseFg, opacityToU8(gray));
                    if (graphemeAware or linkAware) {
                        self.setCellWithAlphaBlendingCell(destX, destY, makeCell(char, fg, bg, 0));
                    } else if (imageAware) {
                        self.setCellWithAlphaBlendingRawImageAware(destX, destY, makeCell(char, fg, bg, 0));
                    } else {
                        self.setCellWithAlphaBlendingRawCell(destX, destY, makeCell(char, fg, bg, 0));
                    }
                }
            }
        }
    }
};

fn getPixelColor(idx: usize, data: [*]const u8, dataLen: usize, bgra: bool) RGBA {
    if (idx + 3 >= dataLen) {
        return ansi.rgbColor(255, 0, 255, 0); // Return Transparent Magenta for out-of-bounds
    }
    var rByte: u8 = undefined;
    var gByte: u8 = undefined;
    var bByte: u8 = undefined;
    var aByte: u8 = undefined;

    if (bgra) {
        bByte = data[idx];
        gByte = data[idx + 1];
        rByte = data[idx + 2];
        aByte = data[idx + 3];
    } else { // Assume RGBA
        rByte = data[idx];
        gByte = data[idx + 1];
        bByte = data[idx + 2];
        aByte = data[idx + 3];
    }

    return ansi.rgbColor(rByte, gByte, bByte, aByte);
}

pub const quadrantChars = [_]u32{
    32, // 0000
    0x2597, // 0001 BR ░
    0x2596, // 0010 BL ░
    0x2584, // 0011 Lower Half Block ▄
    0x259D, // 0100 TR ░
    0x2590, // 0101 Right Half Block ▐
    0x259E, // 0110 TR+BL ░
    0x259F, // 0111 TR+BL+BR ░
    0x2598, // 1000 TL ░
    0x259A, // 1001 TL+BR ░
    0x258C, // 1010 Left Half Block ▌
    0x2599, // 1011 TL+BL+BR ░
    0x2580, // 1100 Upper Half Block ▀
    0x259C, // 1101 TL+TR+BR ░
    0x259B, // 1110 TL+TR+BL ░
    0x2588, // 1111 Full Block █
};

fn quadrantIndex(char: u32) u4 {
    for (quadrantChars, 0..) |candidate, index| {
        if (candidate == char) return @intCast(index);
    }
    return 15;
}

fn colorDistance(a: RGBA, b: RGBA) f32 {
    const dr = @as(f32, @floatFromInt(ansi.red(a))) - @as(f32, @floatFromInt(ansi.red(b)));
    const dg = @as(f32, @floatFromInt(ansi.green(a))) - @as(f32, @floatFromInt(ansi.green(b)));
    const db = @as(f32, @floatFromInt(ansi.blue(a))) - @as(f32, @floatFromInt(ansi.blue(b)));
    return dr * dr + dg * dg + db * db;
}

fn closestColorIndex(pixel: RGBA, candidates: [2]RGBA) u1 {
    return if (colorDistance(pixel, candidates[0]) <= colorDistance(pixel, candidates[1])) 0 else 1;
}

fn averageColorRgba(pixels: []const RGBA) RGBA {
    if (pixels.len == 0) return ansi.rgbColor(0, 0, 0, 0);

    var sumR: u32 = 0;
    var sumG: u32 = 0;
    var sumB: u32 = 0;
    var sumA: u32 = 0;

    for (pixels) |p| {
        sumR += ansi.red(p);
        sumG += ansi.green(p);
        sumB += ansi.blue(p);
        sumA += ansi.alpha(p);
    }

    const len: u32 = @intCast(pixels.len);
    return ansi.rgbColor(
        @intCast((sumR + len / 2) / len),
        @intCast((sumG + len / 2) / len),
        @intCast((sumB + len / 2) / len),
        @intCast((sumA + len / 2) / len),
    );
}

fn luminance(color: RGBA) f32 {
    return 0.2126 * ansi.redF(color) + 0.7152 * ansi.greenF(color) + 0.0722 * ansi.blueF(color);
}

pub const QuadrantResult = struct {
    char: u32,
    fg: RGBA,
    bg: RGBA,
};

// Calculate the quadrant block character and colors from RGBA pixels
fn renderQuadrantBlock(pixels: [4]RGBA) QuadrantResult {
    // 1. Find the most different pair of pixels
    var p_idxA: u3 = 0;
    var p_idxB: u3 = 1;
    var maxDist = colorDistance(pixels[0], pixels[1]);

    inline for (0..4) |i| {
        inline for ((i + 1)..4) |j| {
            const dist = colorDistance(pixels[i], pixels[j]);
            if (dist > maxDist) {
                p_idxA = @intCast(i);
                p_idxB = @intCast(j);
                maxDist = dist;
            }
        }
    }
    const p_candA = pixels[p_idxA];
    const p_candB = pixels[p_idxB];

    // 2. Determine chosen_dark_color and chosen_light_color based on luminance
    var chosen_dark_color: RGBA = undefined;
    var chosen_light_color: RGBA = undefined;

    if (luminance(p_candA) <= luminance(p_candB)) {
        chosen_dark_color = p_candA;
        chosen_light_color = p_candB;
    } else {
        chosen_dark_color = p_candB;
        chosen_light_color = p_candA;
    }

    // 3. Classify quadrants and build quadrantBits
    var quadrantBits: u4 = 0;
    const bitValues = [_]u4{ 8, 4, 2, 1 };

    inline for (0..4) |i| {
        const pixelRgba = pixels[i];
        if (closestColorIndex(pixelRgba, .{ chosen_dark_color, chosen_light_color }) == 0) {
            quadrantBits |= bitValues[i];
        }
    }

    // 4. Construct Result
    if (quadrantBits == 0) { // All light
        return .{
            .char = 32,
            .fg = chosen_dark_color,
            .bg = averageColorRgba(pixels[0..4]),
        };
    } else if (quadrantBits == 15) { // All dark
        return .{
            .char = quadrantChars[15],
            .fg = averageColorRgba(pixels[0..4]),
            .bg = chosen_light_color,
        };
    } else { // Mixed pattern
        return .{
            .char = quadrantChars[quadrantBits],
            .fg = chosen_dark_color,
            .bg = chosen_light_color,
        };
    }
}
