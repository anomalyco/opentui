//! Shared harness for seeded model tests (markdown-highlight-ssot-models.md, 3.1): generate a
//! command list from a seed, run it against the system and its oracle, and on a failure shrink
//! the list (drop chunks of n/2 down to 1, then simplify each command) while it fails the same
//! property at a step of the same kind, and print the trace.
//!
//! An error `run` returns is a failure too, named after the error, at no step.
//!
//! Environment: MODEL_SEED=<n> runs one seed, MODEL_SEEDS=<n> sets how many seeds run,
//! MODEL_SKIP=<property,...> ignores failures of the named properties (a check site returns
//! `fail`'s failure only when it is not null, so the seed goes on), MODEL_TRACE=1 prints
//! each seed before it runs (a panic aborts the process before any report), MODEL_STATS=1
//! prints the counts a test made after a passing check.
const std = @import("std");

pub const Failure = struct {
    property: []const u8,
    step: usize,
};

/// MODEL_SKIP's list while `check` runs.
var skip: []const u8 = "";

/// A failure of `property` at `step`, or null when MODEL_SKIP lists the property. A name holds
/// no comma: MODEL_SKIP could not name it.
pub fn fail(property: []const u8, step: usize) ?Failure {
    std.debug.assert(std.mem.indexOfScalar(u8, property, ',') == null);
    return if (listed(skip, property)) null else .{ .property = property, .step = step };
}

/// How often a command took effect or a property compared, as a test counts them: a check that
/// never runs passes too.
var counts: [32]struct { name: []const u8, n: u64 } = undefined;
var count_names: usize = 0;

pub fn count(name: []const u8) void {
    for (counts[0..count_names]) |*entry| {
        if (std.mem.eql(u8, entry.name, name)) {
            entry.n += 1;
            return;
        }
    }
    std.debug.assert(count_names < counts.len);
    counts[count_names] = .{ .name = name, .n = 1 };
    count_names += 1;
}

pub const Options = struct {
    seeds: u64,
    steps: usize,
};

/// `Context` provides:
///   Command: type
///   generate(self, arena, random, steps) ![]Command
///   run(self, arena, commands) !?Failure
///   simplify(self, arena, command) ![]const Command   (smaller commands to try, or none)
///   format(self, command, writer) void       (one trace line)
pub fn check(comptime Context: type, context: *Context, default: Options) !void {
    var arena_state = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena_state.deinit();
    const arena = arena_state.allocator();
    const seed_value = environment(arena, "MODEL_SEED");
    const seeds = if (environment(arena, "MODEL_SEEDS")) |text| try std.fmt.parseInt(u64, text, 10) else default.seeds;
    skip = environment(arena, "MODEL_SKIP") orelse "";
    defer skip = "";
    // Seeds a site stopped at a skipped failure (an error, or a site that cannot go on).
    var unchecked: u64 = 0;
    defer if (unchecked > 0) std.debug.print("model: {d} seeds unchecked after a skipped failure\n", .{unchecked});
    const trace = environment(arena, "MODEL_TRACE") != null;
    count_names = 0;
    var seed: u64 = if (seed_value) |text| try std.fmt.parseInt(u64, text, 10) else 0;
    const last = if (seed_value != null) seed + 1 else seeds;
    while (seed < last) : (seed += 1) {
        var run_arena = std.heap.ArenaAllocator.init(std.testing.allocator);
        defer run_arena.deinit();
        const ra = run_arena.allocator();
        var prng = std.Random.DefaultPrng.init(seed);
        const commands = try context.generate(ra, prng.random(), default.steps);
        if (trace) std.debug.print("model: seed {d}\n", .{seed});
        const failure = outcome(Context, context, ra, commands) orelse continue;
        if (listed(skip, failure.property)) {
            unchecked += 1;
            continue;
        }
        const identity: Identity(Context) = .{ .property = failure.property, .kind = kindAt(Context, commands, failure.step) };
        const shrunk = try shrink(Context, context, ra, commands, identity);
        std.debug.print("model failure: seed {d}, property {s}, shrunk to {d} commands:\n", .{ seed, failure.property, shrunk.len });
        for (shrunk) |command| {
            var buffer: [512]u8 = undefined;
            var writer = std.Io.Writer.fixed(&buffer);
            context.format(command, &writer);
            std.debug.print("  {s}\n", .{writer.buffered()});
        }
        return error.ModelFailure;
    }
    if (environment(arena, "MODEL_STATS") != null) {
        for (counts[0..count_names]) |entry| std.debug.print("{s}: {d}\n", .{ entry.name, entry.n });
    }
}

/// What a shrunk trace must still fail: the same property, at a step of the same kind (a
/// property alone could drift to another bug that breaks it at another kind of step). An error
/// has no step, so no kind.
fn Identity(comptime Context: type) type {
    return struct { property: []const u8, kind: ?std.meta.Tag(Context.Command) };
}

/// The run's failure; an error the system returns is one named after it, at no step.
fn outcome(comptime Context: type, context: *Context, arena: std.mem.Allocator, commands: []const Context.Command) ?Failure {
    return context.run(arena, commands) catch |err| .{ .property = @errorName(err), .step = commands.len };
}

fn kindAt(comptime Context: type, commands: []const Context.Command, step: usize) ?std.meta.Tag(Context.Command) {
    return if (step < commands.len) std.meta.activeTag(commands[step]) else null;
}

fn shrink(comptime Context: type, context: *Context, arena: std.mem.Allocator, initial: []const Context.Command, identity: Identity(Context)) ![]const Context.Command {
    var current = initial;
    var chunk = @max(1, current.len / 2);
    while (chunk >= 1) {
        var start: usize = 0;
        var removed_any = false;
        while (start < current.len) {
            const end = @min(current.len, start + chunk);
            const candidate = try std.mem.concat(arena, Context.Command, &.{ current[0..start], current[end..] });
            if (try failsWith(Context, context, arena, candidate, identity)) {
                current = candidate;
                removed_any = true;
            } else {
                start = end;
            }
        }
        if (chunk == 1 and !removed_any) break;
        if (!removed_any) chunk /= 2;
    }
    // Simplify each command while the failure stays: the first smaller command that keeps it.
    const result = try arena.dupe(Context.Command, current);
    for (result) |*command| {
        simpler: while (true) {
            const saved = command.*;
            for (try context.simplify(arena, saved)) |candidate| {
                if (std.meta.eql(candidate, saved)) continue;
                command.* = candidate;
                if (try failsWith(Context, context, arena, result, identity)) continue :simpler;
            }
            command.* = saved;
            break;
        }
    }
    return result;
}

fn failsWith(comptime Context: type, context: *Context, arena: std.mem.Allocator, commands: []const Context.Command, identity: Identity(Context)) !bool {
    const failure = outcome(Context, context, arena, commands) orelse return false;
    return std.mem.eql(u8, failure.property, identity.property) and kindAt(Context, commands, failure.step) == identity.kind;
}

fn listed(list: []const u8, name: []const u8) bool {
    var it = std.mem.splitScalar(u8, list, ',');
    while (it.next()) |item| {
        if (std.mem.eql(u8, item, name)) return true;
    }
    return false;
}

pub fn environment(arena: std.mem.Allocator, key: []const u8) ?[]const u8 {
    return std.testing.environ.getAlloc(arena, key) catch null;
}
