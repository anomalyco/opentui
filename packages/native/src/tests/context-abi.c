#ifdef __linux__
#define _GNU_SOURCE
#include <link.h>
#include <string.h>

/* glibc zeroes the TLS block of a library linked at start for every thread of the host. */
static int library_tls(struct dl_phdr_info *info, size_t size, void *total) {
    (void)size;
    for (int i = 0; i < info->dlpi_phnum && strstr(info->dlpi_name, "libopentui"); i++)
        if (info->dlpi_phdr[i].p_type == PT_TLS) *(size_t *)total += info->dlpi_phdr[i].p_memsz;
    return 0;
}
#endif

#include "opentui.h"
#include "opentui-video.h"
#include <assert.h>
#include <math.h>
#include <string.h>

/* The ABI generator checks every record layout with the C compiler. */
_Static_assert(sizeof(uintptr_t) == 8, "framebuffer addresses require 64-bit targets");
_Static_assert(sizeof(otv_info) == 40, "otv_info size mismatch");
_Static_assert(sizeof(otv_limits) == 16, "otv_limits size mismatch");
_Static_assert(sizeof(otv_region) == 16, "otv_region size mismatch");
_Static_assert(sizeof(ot_video_decoder_vtable) == 88, "ot_video_decoder_vtable size mismatch");

#ifdef _WIN32
#include <windows.h>
static DWORD WINAPI wrong_thread(void *arg) {
#else
#include <pthread.h>
static void *wrong_thread(void *arg) {
#endif
    ot_context_error error = {sizeof(error), OT_CONTEXT_ABI_VERSION, OT_OK, 0};
    const ot_handle sentinel = {UINT64_MAX, UINT32_MAX, UINT32_MAX};
    ot_handle output = sentinel;
    assert(ot_buffer_create(arg, NULL, &output) == OT_WRONG_THREAD);
    assert(memcmp(&output, &sentinel, sizeof(output)) == 0);
    assert(ot_context_get_last_error(arg, &error) == OT_WRONG_THREAD);
    assert(ot_context_destroy(arg) == OT_WRONG_THREAD);
    return 0;
}

static ot_context *edit_context;
static ot_handle edit_handle;
static uint32_t edit_events;

static void edit_event(uint64_t context_id, uint32_t slot, uint32_t generation, uint32_t event) {
    assert(context_id == edit_handle.context_id);
    assert(slot == edit_handle.slot && generation == edit_handle.generation);
    assert(event == OT_EDIT_CURSOR_CHANGED || event == OT_EDIT_CONTENT_CHANGED);
    edit_events |= event;
    assert(ot_context_set_edit_event_callback(edit_context, NULL) == OT_CONTEXT_BUSY);
    assert(ot_context_destroy(edit_context) == OT_CONTEXT_BUSY);
}

static void editor(ot_context *context) {
    const ot_edit_buffer_options options = {
        .struct_size = sizeof(options), .abi_version = OT_CONTEXT_ABI_VERSION,
        .width_method = OT_WIDTH_METHOD_UNICODE,
    };
    ot_handle view;
    assert(ot_edit_buffer_create(context, &options, &edit_handle) == OT_OK);
    assert(ot_editor_view_create(context, &edit_handle, 8, 2, &view) == OT_OK);
    edit_context = context;
    assert(ot_context_set_edit_event_callback(context, edit_event) == OT_OK);
    uint8_t source[] = "a\xc3\xa9\nq";
    assert(ot_edit_buffer_set_text(context, &edit_handle, source, sizeof(source) - 1, 0) == OT_OK);
    memset(source, 'x', sizeof(source));
    assert(edit_events == (OT_EDIT_CURSOR_CHANGED | OT_EDIT_CONTENT_CHANGED));
    uint32_t count = UINT32_MAX;
    assert(ot_edit_buffer_get_text(context, &edit_handle, NULL, 0, &count) == OT_OK && count == 5);
    count = UINT32_MAX;
    assert(ot_edit_buffer_get_text(context, &edit_handle, source, 4, &count) == OT_INVALID_ARGUMENT);
    assert(count == UINT32_MAX && source[0] == 'x');
    assert(ot_edit_buffer_get_text(context, &edit_handle, source, sizeof(source), &count) == OT_OK);
    assert(count == 5 && memcmp(source, "a\xc3\xa9\nq", 5) == 0);
    assert(ot_context_set_edit_event_callback(context, NULL) == OT_OK);
    assert(ot_edit_buffer_destroy(context, &edit_handle) == OT_OK);
    assert(ot_editor_view_destroy(context, &view) == OT_STALE_HANDLE);
    edit_context = NULL;
}

static void buffer_lease(ot_context *context, ot_context *foreign) {
    const ot_buffer_options options = {
        .struct_size = sizeof(options), .abi_version = OT_CONTEXT_ABI_VERSION,
        .width = 4, .height = 1, .width_method = OT_WIDTH_METHOD_UNICODE,
        .flags = OT_BUFFER_RESPECT_ALPHA,
    };
    const ot_handle sentinel = {UINT64_MAX, UINT32_MAX, UINT32_MAX};
    ot_handle buffer = sentinel;
    assert(ot_buffer_create(context, NULL, &buffer) == OT_INVALID_ARGUMENT);
    assert(memcmp(&buffer, &sentinel, sizeof(buffer)) == 0);
    assert(ot_buffer_create(context, &options, &buffer) == OT_OK);
    ot_buffer_lease_snapshot snapshot = {
        .struct_size = sizeof(snapshot), .abi_version = OT_CONTEXT_ABI_VERSION, .char_ptr = UINT64_MAX,
    };
    const ot_buffer_lease_snapshot before = snapshot;
    assert(ot_buffer_acquire_lease(foreign, &buffer, &snapshot) == OT_WRONG_CONTEXT);
    assert(memcmp(&snapshot, &before, sizeof(snapshot)) == 0);
    assert(ot_buffer_acquire_lease(context, &buffer, &snapshot) == OT_OK);
    uint32_t *chars = (uint32_t *)(uintptr_t)snapshot.char_ptr;
    uint16_t *fg = (uint16_t *)(uintptr_t)snapshot.fg_ptr;
    uint16_t *bg = (uint16_t *)(uintptr_t)snapshot.bg_ptr;
    uint32_t *attributes = (uint32_t *)(uintptr_t)snapshot.attributes_ptr;
    const uint16_t background[4] = {68, 85, 102, 255};
    const ot_buffer_draw_clear clear = {
        .header = {
            .struct_size = sizeof(ot_buffer_draw_clear),
            .abi_version = OT_CONTEXT_ABI_VERSION,
            .operation = OT_BUFFER_DRAW_CLEAR,
        },
        .background = {68, 85, 102, 255},
    };
    const ot_buffer_draw_text_record text = {
        .header = {
            .struct_size = sizeof(ot_buffer_draw_text_record),
            .abi_version = OT_CONTEXT_ABI_VERSION,
            .operation = OT_BUFFER_DRAW_TEXT,
        },
        .foreground = {17, 34, 51, 255},
        .attributes = 1,
    };
    assert(snapshot.width == 4 && snapshot.height == 1);
    assert(ot_buffer_draw(context, &buffer, NULL, &clear.header, NULL, NULL, 0, NULL, 0) == OT_OK);
    assert(ot_buffer_draw(context, &buffer, NULL, &text.header, NULL, (const uint8_t *)"A", 1, NULL, 0) == OT_OK);
    assert(chars[0] == 'A' && attributes[0] == 1);
    assert(memcmp(fg, text.foreground, sizeof(text.foreground)) == 0);
    assert(memcmp(bg, background, sizeof(background)) == 0);
    assert(ot_buffer_draw(context, &buffer, NULL, &text.header, NULL, NULL, 1, NULL, 0) == OT_INVALID_ARGUMENT);
    assert(chars[0] == 'A');
    assert(ot_buffer_destroy(context, &snapshot.lease) == OT_WRONG_KIND);
    assert(ot_buffer_resize(context, &buffer, 2, 1) == OT_OK);
    assert(ot_buffer_lease_validate(context, &snapshot.lease) == OT_STALE_LEASE);
    assert(ot_buffer_destroy(context, &buffer) == OT_OK);
    assert(ot_buffer_destroy(context, &buffer) == OT_STALE_HANDLE);
    assert(ot_context_destroy(context) == OT_CONTEXT_BUSY);
    assert(chars[0] == 'A' && attributes[0] == 1);
    assert(ot_buffer_lease_release(context, &snapshot.lease) == OT_OK);
    assert(ot_buffer_lease_release(context, &snapshot.lease) == OT_STALE_HANDLE);
}

static void rendered_output(ot_context *context) {
    const ot_session_options transport = {
        .struct_size = sizeof(transport), .abi_version = OT_CONTEXT_ABI_VERSION,
        .chunk_size = 4096, .span_capacity = 2, .max_bytes = 8192,
    };
    const ot_session_renderer_options renderer = {
        .struct_size = sizeof(renderer), .abi_version = OT_CONTEXT_ABI_VERSION,
        .width = 8, .height = 4, .remote = 1,
    };
    ot_handle session, root, box;
    assert(ot_session_create(context, &transport, &session) == OT_OK);
    assert(ot_session_attach_renderer(context, &session, &renderer) == OT_OK);
    assert(ot_scene_create_node(context, &session, OT_SCENE_ROOT, 100, &root) == OT_OK);
    assert(ot_scene_create_node(context, &session, OT_SCENE_BOX, 101, &box) == OT_OK);
    assert(ot_scene_set_style(context, &box, OT_STYLE_DIMENSION, OT_DIMENSION_WIDTH,
        OT_EDGE_NONE, OT_UNIT_POINT, 4, OT_STYLE_DISABLE_FLEX_SHRINK) == OT_OK);
    assert(ot_scene_set_style(context, &box, OT_STYLE_DIMENSION, OT_DIMENSION_HEIGHT,
        OT_EDGE_NONE, OT_UNIT_POINT, 2, OT_STYLE_DISABLE_FLEX_SHRINK) == OT_OK);
    assert(ot_scene_move_node(context, &box, &root, 0) == OT_OK);
    const uint16_t background[4] = {0, 0, 0, 255};
    ot_scene_frame_request frame = {.struct_size = sizeof(frame), .abi_version = OT_CONTEXT_ABI_VERSION};
    assert(ot_scene_paint(context, &session, background, 1, 0, NULL) == OT_INVALID_ARGUMENT);
    assert(ot_scene_paint(context, &session, background, 1, 0, &frame) == OT_OK);
    assert(frame.kind == OT_SCENE_FRAME_DONE);
    ot_scene_layout layout = {.struct_size = sizeof(layout), .abi_version = OT_CONTEXT_ABI_VERSION};
    assert(ot_scene_get_layout(context, &box, OT_LAYOUT_PUBLIC, &layout) == OT_OK);
    assert(layout.width == 4 && layout.height == 2);
    uint32_t result = UINT32_MAX;
    assert(ot_session_render(context, &session, 1, &result) == OT_FRAME_BUSY && result == UINT32_MAX);
    assert(ot_scene_frame_commit(context, &session, &frame, 2, &result) == OT_INVALID_ARGUMENT);
    assert(result == UINT32_MAX);
    assert(ot_scene_frame_commit(context, &session, &frame, 1, &result) == OT_OK && result == OT_RENDER_PENDING);
    assert(ot_scene_frame_commit(context, &session, &frame, 1, &result) == OT_STALE_FRAME);
    const ot_scene_frame_request previous = frame;
    assert(ot_scene_paint(context, &session, background, 1, 0, &frame) == OT_OUTPUT_BUSY);
    assert(memcmp(&previous, &frame, sizeof(frame)) == 0);
    uint8_t bytes[17];
    ot_output_ticket ticket;
    uint32_t delivered = 0;
    for (uint32_t work = 0; work < 1024; work++) {
        assert(ot_session_read_output(context, &session, bytes, sizeof(bytes), &ticket) == OT_OK);
        if (!ticket.byte_count) break;
        assert(work < 1023 && ticket.byte_count <= sizeof(bytes));
        delivered += ticket.byte_count;
        assert(ot_session_complete_output(context, &session, &ticket, 1) == OT_OK);
        assert(ot_session_complete_output(context, &session, &ticket, 1) == OT_STALE_OUTPUT);
    }
    assert(delivered > 0);
    uint32_t hit = 0;
    assert(ot_scene_hit_test(context, &session, 0, 0, &hit) == OT_OK && hit == 101);
    // Clearing detaches the box; clearing the empty root again changes nothing.
    assert(ot_scene_clear_children(context, &root) == OT_OK && ot_scene_clear_children(context, &root) == OT_OK);
    assert(ot_session_destroy(context, &session) == OT_OK);
    assert(ot_scene_destroy_node(context, &root) == OT_STALE_HANDLE);
}

_Static_assert(sizeof(ot_input_event) == 32, "ot_input_event is 32 bytes");
_Static_assert(sizeof(ot_input_drain) == 32, "ot_input_drain is 32 bytes");

static void input_events(ot_context *context) {
    const ot_session_options transport = {
        .struct_size = sizeof(transport), .abi_version = OT_CONTEXT_ABI_VERSION,
        .chunk_size = 4096, .span_capacity = 2, .max_bytes = 8192,
    };
    ot_handle session;
    assert(ot_session_create(context, &transport, &session) == OT_OK);
    ot_input_event records[8];
    uint8_t payload[2 * OT_INPUT_PAYLOAD_BYTES_MIN];
    ot_input_drain drain = {.struct_size = sizeof(drain), .abi_version = OT_CONTEXT_ABI_VERSION};
    const uint8_t bytes[] = "\x1b[1;5A\x1b";
    assert(ot_session_input_feed(context, &session, bytes, sizeof(bytes) - 1, 1, records, OT_INPUT_EVENTS_MIN - 1,
        payload, sizeof(payload), &drain) == OT_INVALID_ARGUMENT);
    assert(ot_session_input_feed(context, &session, bytes, sizeof(bytes) - 1, 1, records, 8,
        payload, sizeof(payload), &drain) == OT_OK);
    assert(drain.consumed == sizeof(bytes) - 1 && drain.count == 1 && drain.deadline_ns == 1 + OT_INPUT_TIMEOUT_NS);
    assert(records[0].kind == OT_INPUT_KEY && records[0].code == OT_INPUT_KEY_UP);
    assert(records[0].modifiers == OT_INPUT_MOD_CTRL && records[0].raw_len == 6);
    assert(ot_session_input_feed(context, &session, NULL, 0, drain.deadline_ns, records, OT_INPUT_EVENTS_MIN,
        payload, sizeof(payload), &drain) == OT_OK);
    assert(drain.count == 1 && records[0].code == OT_INPUT_KEY_ESCAPE && drain.deadline_ns == 0);
    assert(ot_session_input_expect(context, &session,
        OT_INPUT_EXPECT_REPLIES | OT_INPUT_EXPECT_KITTY_KEYBOARD | OT_INPUT_EXPECT_CURSOR_POSITION |
        OT_INPUT_EXPECT_SENTINEL | OT_INPUT_EXPECT_ESCAPE_PREFIX) == OT_OK);
    assert(ot_session_input_expect(context, &session, OT_INPUT_EXPECT_ESCAPE_PREFIX << 1) == OT_INVALID_ARGUMENT);
    /* ESCAPE_PREFIX alone implies KITTY_KEYBOARD: CSI 1 ; 2 R is a reply, not Shift+F3. */
    assert(ot_session_input_expect(context, &session, OT_INPUT_EXPECT_ESCAPE_PREFIX) == OT_OK);
    assert(ot_session_input_feed(context, &session, (const uint8_t *)"\x1b[1;2R", 6, 2 * OT_INPUT_TIMEOUT_NS, records,
        OT_INPUT_EVENTS_MIN, payload, sizeof(payload), &drain) == OT_OK);
    assert(drain.count == 1 && records[0].kind != OT_INPUT_KEY);
    assert(ot_session_input_feed(context, &session, (const uint8_t *)"\x1b", 1, 2 * OT_INPUT_TIMEOUT_NS, records,
        OT_INPUT_EVENTS_MIN, payload, sizeof(payload), &drain) == OT_OK);
    assert(drain.consumed == 1 && drain.count == 1 && records[0].code == OT_INPUT_KEY_ESCAPE && drain.deadline_ns == 0);
    assert(ot_session_input_reset(context, &session, 0) == OT_OK);
    assert(ot_session_destroy(context, &session) == OT_OK);
}

static void terminal_scrollbar(ot_context *context) {
    const ot_embedded_terminal_options options = {
        .struct_size = sizeof(options), .abi_version = OT_CONTEXT_ABI_VERSION,
        .cols = 4, .rows = 2, .max_scrollback = 4096,
    };
    ot_handle terminal;
    const ot_status status = ot_embedded_terminal_create(context, &options, &terminal);
    if (status == OT_UNSUPPORTED_RESOURCE) return;
    assert(status == OT_OK);
    const uint8_t lines[] = "1\r\n2\r\n3\r\n4\r\n5";
    assert(ot_embedded_terminal_write(context, &terminal, lines, sizeof(lines) - 1) == OT_OK);
    assert(ot_embedded_terminal_command(context, &terminal, OT_EMBEDDED_TERMINAL_SCROLL, -1) == OT_OK);
    ot_embedded_terminal_scrollbar bar = {sizeof(bar), OT_CONTEXT_ABI_VERSION, 9, 9, 9, 0};
    assert(ot_embedded_terminal_scrollbar_get(context, &terminal, &bar) == OT_OK);
    assert(bar.struct_size == sizeof(bar) && bar.offset == 1 && bar.total == 5 && bar.visible == 2);
    bar.struct_size--;
    assert(ot_embedded_terminal_scrollbar_get(context, &terminal, &bar) == OT_INVALID_ARGUMENT);
    assert(ot_embedded_terminal_destroy(context, &terminal) == OT_OK);
}

static float audio_peak(ot_context *context, const ot_handle *engine) {
    float samples[64], peak = 0;
    assert(ot_audio_mix(context, engine, samples, 32, 2) == OT_OK);
    for (uint32_t i = 0; i < 64; i++) peak = samples[i] > peak ? samples[i] : peak;
    return peak;
}

static void audio(ot_context *context, ot_context *foreign) {
    /* 480 frames of 16-bit mono WAV at 48 kHz, at half scale. */
    uint8_t wav[44 + 960] = "RIFF\xe4\x03\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x80\xbb\0\0\0\x77\x01\0\x02\0\x10\0data\xc0\x03\0\0";
    for (uint32_t i = 45; i < sizeof(wav); i += 2) wav[i] = 0x40;
    const ot_handle sentinel = {UINT64_MAX, UINT32_MAX, UINT32_MAX};
    ot_handle engine = sentinel, other;
    ot_context_error error = {sizeof(error), OT_CONTEXT_ABI_VERSION, OT_OK, 0};
    uint32_t sound = UINT32_MAX, voice = UINT32_MAX, extra;
    float samples[2];
    assert(ot_audio_create(context, NULL) == OT_INVALID_ARGUMENT);
    assert(ot_audio_create(context, &engine) == OT_OK && ot_audio_create(context, &other) == OT_OK);
    assert(ot_audio_start(foreign, &engine, OT_AUDIO_START_NO_DEVICE) == OT_WRONG_CONTEXT);
    assert(ot_audio_start(context, &engine, OT_AUDIO_START_NO_DEVICE << 1) == OT_INVALID_ARGUMENT);
    assert(ot_audio_load(context, &engine, wav + 8, 36, &sound) == OT_AUDIO_DECODE_FAILED && sound == UINT32_MAX);
    assert(ot_context_get_last_error(context, &error) == OT_OK && error.status == OT_AUDIO_DECODE_FAILED);
    assert(ot_audio_load(context, &engine, wav, sizeof(wav), &sound) == OT_OK && sound != 0);
    assert(ot_audio_play(context, &engine, sound + 1, 1, &voice) == OT_STALE_HANDLE && voice == UINT32_MAX);
    assert(ot_audio_play(context, &engine, sound, 4.5f, &voice) == OT_INVALID_ARGUMENT);
    assert(ot_audio_play(context, &engine, sound, 0.5f, &voice) == OT_OK && voice != 0);
    assert(audio_peak(context, &engine) == 0);
    assert(ot_audio_start(context, &engine, OT_AUDIO_START_NO_DEVICE) == OT_OK);
    assert(audio_peak(context, &engine) == 0.25f);
    assert(ot_audio_set_volume(context, &engine, -1) == OT_INVALID_ARGUMENT);
    assert(ot_audio_set_volume(context, &engine, NAN) == OT_INVALID_ARGUMENT);
    assert(ot_audio_set_volume(context, &engine, 4) == OT_OK);
    assert(ot_audio_set_volume(context, &engine, 0) == OT_OK && audio_peak(context, &engine) == 0);
    assert(ot_audio_mix(context, &engine, samples, 1, 1) == OT_OK);
    assert(ot_audio_mix(context, &engine, samples, 1, 3) == OT_INVALID_ARGUMENT);
    assert(ot_audio_stop_voice(context, &engine, voice) == OT_OK);
    assert(ot_audio_stop_voice(context, &engine, voice) == OT_STALE_HANDLE);
    assert(ot_audio_stop_voice(context, &engine, 0) == OT_STALE_HANDLE);
    /* A voice that ends and is reaped keeps its ID from naming the slot's next voice. */
    assert(ot_audio_set_volume(context, &engine, 1) == OT_OK);
    assert(ot_audio_play(context, &engine, sound, 1, &voice) == OT_OK);
    for (uint32_t i = 0; i < 17; i++) audio_peak(context, &engine);
    assert(ot_audio_play(context, &engine, sound, 1, &extra) == OT_OK && extra != voice);
    assert(ot_audio_stop_voice(context, &engine, voice) == OT_STALE_HANDLE && audio_peak(context, &engine) > 0);
    assert(ot_audio_stop_voice(context, &engine, extra) == OT_OK);
    for (uint32_t i = 0; i < 32; i++) assert(ot_audio_play(context, &engine, sound, 1, &extra) == OT_OK);
    assert(ot_audio_play(context, &engine, sound, 1, &extra) == OT_OBJECT_LIMIT);
    assert(ot_audio_stop(context, &engine) == OT_OK && audio_peak(context, &engine) == 0);
    assert(ot_buffer_destroy(context, &engine) == OT_WRONG_KIND);
    assert(ot_audio_destroy(context, &engine) == OT_OK);
    assert(ot_audio_destroy(context, &engine) == OT_STALE_HANDLE);
    assert(ot_audio_play(context, &engine, sound, 1, &voice) == OT_STALE_HANDLE);
    /* Context destruction releases the other engine. */
    assert(ot_audio_start(context, &other, OT_AUDIO_START_NO_DEVICE) == OT_OK);
}

static int fake_video_opens = 0;
static int fake_video_closes = 0;
static uint8_t fake_video_rgba[16] = {255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255};
static uint8_t fake_video_token = 0;

static int32_t fake_v_open(const char *path, const otv_limits *limits, otv_decoder **out_dec, otv_info *out_info,
                           char *err, uint32_t err_cap) {
    (void)path; (void)limits; (void)err; (void)err_cap;
    fake_video_opens++;
    *out_dec = (otv_decoder *)&fake_video_token;
    memset(out_info, 0, sizeof(*out_info));
    out_info->duration_us = 2000000;
    out_info->width = 2;
    out_info->height = 2;
    out_info->fps_num = 10;
    out_info->fps_den = 1;
    return OTV_OK;
}
static void fake_v_close(otv_decoder **dec) { if (dec && *dec) { fake_video_closes++; *dec = NULL; } }
static int32_t fake_v_seek(otv_decoder *dec, int64_t t, int64_t vt) { (void)dec; (void)t; (void)vt; return OTV_OK; }
static int32_t fake_v_size(otv_decoder *dec, uint32_t w, uint32_t h, uint32_t cover, const otv_region *crop) {
    (void)dec; (void)w; (void)h; (void)cover; (void)crop; return OTV_OK;
}
static int32_t fake_v_decode(otv_decoder *dec, int64_t t, const uint8_t **rgba, uint32_t *w, uint32_t *h,
                             uint32_t *s, int64_t *pts, uint64_t *ser) {
    (void)dec; *rgba = fake_video_rgba; *w = 2; *h = 2; *s = 8; *pts = t; *ser = 1; return OTV_OK;
}
static int32_t fake_v_audio(otv_decoder *dec, float *pcm, uint32_t cap, uint32_t *out) {
    (void)dec; (void)pcm; (void)cap; *out = 0; return OTV_OK;
}
static const char *fake_v_err(const otv_decoder *dec) { (void)dec; return ""; }
static const char *fake_v_serr(const otv_decoder *dec, uint32_t a) { (void)dec; (void)a; return ""; }
static uint64_t fake_v_count(const otv_decoder *dec) { (void)dec; return 1; }
static void fake_v_cancel(otv_decoder *dec, uint32_t c) { (void)dec; (void)c; }

static void video_decoder(ot_context *context) {
    const ot_session_options opts = {
        .struct_size = sizeof(opts), .abi_version = OT_CONTEXT_ABI_VERSION,
        .chunk_size = 4096, .span_capacity = 2, .max_bytes = 8192,
    };
    const ot_session_renderer_options renderer = {
        .struct_size = sizeof(renderer), .abi_version = OT_CONTEXT_ABI_VERSION,
        .width = 4, .height = 2,
    };
    ot_handle session = {0, 0, 0}, root = {0, 0, 0}, node = {0, 0, 0};
    assert(ot_session_create(context, &opts, &session) == OT_OK);
    assert(ot_session_attach_renderer(context, &session, &renderer) == OT_OK);
    assert(ot_scene_create_node(context, &session, OT_SCENE_ROOT, 899, &root) == OT_OK);
    assert(ot_scene_create_node(context, &session, OT_SCENE_VIDEO, 900, &node) == OT_OK);
    assert(ot_scene_set_video(context, &node, OT_IMAGE_FIT, NULL) == OT_OK);
    ot_video_info info;
    const uint8_t path[] = "fake.mp4";
    assert(ot_video_open(context, &node, path, 8, 0, &info) == OT_VIDEO_FAILED);
    uint8_t err[256] = {0};
    uint32_t err_len = 0;
    assert(ot_video_get_error(context, &node, err, sizeof(err) - 1, &err_len) == OT_OK);
    assert(strstr((const char *)err, "unavailable") != NULL);

    ot_video_decoder_vtable vt = {
        sizeof(vt), OT_VIDEO_DECODER_ABI_VERSION,
        fake_v_open, fake_v_close, fake_v_seek, fake_v_size, fake_v_decode,
        fake_v_audio, fake_v_err, fake_v_serr, fake_v_count, fake_v_cancel,
    };
    vt.abi_version++;
    assert(ot_video_register_decoder(&vt) == OT_UNSUPPORTED_VERSION);
    vt.abi_version = OT_VIDEO_DECODER_ABI_VERSION;
    vt.struct_size--;
    assert(ot_video_register_decoder(&vt) == OT_INVALID_ARGUMENT);
    vt.struct_size = sizeof(vt);
    assert(ot_video_register_decoder(&vt) == OT_OK);
    assert(ot_video_load_decoder(NULL, 1) == OT_INVALID_ARGUMENT);
    assert(ot_video_load_decoder(path, 0) == OT_INVALID_ARGUMENT);
    assert(ot_video_load_decoder((const uint8_t *)"/no/such/opentui-video", 22) == OT_VIDEO_FAILED);

    assert(ot_video_open(context, &node, path, 8, 0, &info) == OT_OK);
    assert(info.width == 2 && info.height == 2 && info.duration_us == 2000000);
    assert(ot_video_seek(context, &node, 500000) == OT_OK);
    ot_video_state st;
    assert(ot_video_get_state(context, &node, &st) == OT_OK && st.current_time_us == 500000);
    assert(ot_video_register_decoder(NULL) == OT_OK);
    assert(ot_video_get_state(context, &node, &st) == OT_OK);
    assert(ot_video_open(context, &node, path, 8, 0, &info) == OT_VIDEO_FAILED);
    assert(ot_scene_destroy_node(context, &node) == OT_OK);
    assert(ot_scene_destroy_node(context, &root) == OT_OK);
    assert(ot_session_destroy(context, &session) == OT_OK);
    assert(fake_video_opens == 1 && fake_video_closes == 1);
}

int main(void) {
    const ot_context_options valid = {
        .struct_size = sizeof(valid), .abi_version = OT_CONTEXT_ABI_VERSION,
        .object_capacity = 8, .render_cells_max = 64,
    };
    ot_context_options options = valid;
    ot_context *first = (ot_context *)(uintptr_t)1, *second = NULL;
    assert(ot_context_abi_version() == OT_CONTEXT_ABI_VERSION);
#ifdef __linux__
    size_t tls = 0;
    dl_iterate_phdr(library_tls, &tls);
    assert(tls < 4096);
#endif
    assert(ot_context_create(NULL, &first) == OT_INVALID_ARGUMENT && first == NULL);
    options.abi_version++;
    first = (ot_context *)(uintptr_t)1;
    assert(ot_context_create(&options, &first) == OT_UNSUPPORTED_VERSION && first == NULL);
    options = valid;
    options.struct_size--;
    assert(ot_context_create(&options, &first) == OT_INVALID_ARGUMENT && first == NULL);
    assert(ot_context_create(&valid, &first) == OT_OK);
    assert(ot_context_create(&valid, &second) == OT_OK);
    ot_context_error error = {sizeof(error), OT_CONTEXT_ABI_VERSION, OT_OK, 0};
    assert(ot_context_get_last_error(first, NULL) == OT_INVALID_ARGUMENT);
    assert(ot_context_get_last_error(first, &error) == OT_OK && error.status == OT_INVALID_ARGUMENT);
    assert(ot_context_get_last_error(second, &error) == OT_OK && error.status == OT_OK);
    error.abi_version++;
    const ot_context_error before = error;
    assert(ot_context_get_last_error(first, &error) == OT_UNSUPPORTED_VERSION);
    assert(memcmp(&error, &before, sizeof(error)) == 0);
#ifdef _WIN32
    HANDLE thread = CreateThread(NULL, 0, wrong_thread, first, 0, NULL);
    assert(thread != NULL);
    assert(WaitForSingleObject(thread, INFINITE) == WAIT_OBJECT_0);
    assert(CloseHandle(thread));
#else
    pthread_t thread;
    assert(pthread_create(&thread, NULL, wrong_thread, first) == 0);
    assert(pthread_join(thread, NULL) == 0);
#endif
    error.abi_version = OT_CONTEXT_ABI_VERSION;
    assert(ot_context_get_last_error(first, &error) == OT_OK && error.status == OT_UNSUPPORTED_VERSION);
    buffer_lease(first, second);
    editor(first);
    rendered_output(first);
    input_events(first);
    terminal_scrollbar(first);
    audio(first, second);
    video_decoder(first);
    assert(ot_context_destroy(first) == OT_OK);
    assert(ot_context_destroy(second) == OT_OK);
    return 0;
}
