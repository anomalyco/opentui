#ifndef OPENTUI_VIDEO_H
#define OPENTUI_VIDEO_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Process-wide video decoder plugin ABI.
 *
 * A decoder plugin is registered via ot_video_register_decoder(&vtable) or loaded from a
 * shared library exporting OT_VIDEO_DECODER_SYMBOL via ot_video_load_decoder().
 *
 * Ownership and threading:
 * - OpenTUI copies the vtable struct during registration. The referenced functions and any
 *   backing shared library must remain valid while any decoder opened from it is alive and
 *   until every ot_video_open that could have read the registration has returned. In
 *   practice, do not unload a registered decoder while other threads may open videos.
 * - Every pointer returned by the decoder (otv_decoder, RGBA frame buffer, error strings)
 *   is owned and freed exclusively by the decoder. OpenTUI copies pixels and error text
 *   synchronously during each call.
 * - open() may be called concurrently from distinct Contexts on different threads. On a
 *   given decoder instance, decode_frame and stream_error(dec, 0) belong to the video
 *   stream (worker/owner after quiesce), read_audio and stream_error(dec, 1) belong to
 *   the audio stream (serialized against seek, may run concurrently with decode_frame),
 *   and OpenTUI quiesces the worker before calling set_output_size, seek, or close.
 *   cancel() and decoded_frames() may run concurrently with decode_frame().
 * - On failure, open() writes a NUL-terminated UTF-8 message into error_out (when
 *   error_cap > 0) and should leave *out_decoder NULL. otv_info.reserved must be 0.
 *   decode_frame() must emit nonzero out_serial values (0 is reserved for "no frame").
 *   *out_rgba must address at least (*out_stride) * (*out_height) readable bytes (including
 *   last-row padding), valid until the next decode_frame, set_output_size, seek, or close
 *   on that decoder, with width * 4 <= stride <= width * 4 + 4096.
 *   Strings returned by last_error and stream_error must be NUL-terminated (or NULL), are
 *   read up to 256 bytes, and must remain valid until the next call on that stream (or close).
 *   read_audio() returns OTV_OK, OTV_EOF (with *out_frames = 0), or OTV_ERROR.
 */
#define OT_VIDEO_DECODER_ABI_VERSION UINT32_C(1)
#define OT_VIDEO_DECODER_SYMBOL "ot_video_decoder_vtable_get"

typedef struct otv_decoder otv_decoder;

typedef struct otv_info {
    int64_t duration_us;
    uint32_t width;
    uint32_t height;
    uint32_t fps_num;
    uint32_t fps_den;
    uint32_t has_audio;
    /* When has_audio is nonzero, OpenTUI requires 48000 Hz stereo float PCM. */
    uint32_t audio_sample_rate;
    uint32_t audio_channels;
    uint32_t reserved;
} otv_info;

/* Frames above these limits fail to decode, as sources above them fail to open. */
typedef struct otv_limits {
    uint64_t max_pixels;
    uint32_t max_width;
    uint32_t max_height;
} otv_limits;

/* A frame region in source pixels; zero width selects the whole frame. */
typedef struct otv_region {
    uint32_t left;
    uint32_t top;
    uint32_t width;
    uint32_t height;
} otv_region;

enum {
    OTV_OK = 0,
    OTV_EOF = 1,
    OTV_CANCELLED = 2,
    OTV_ERROR = -1,
};

typedef struct ot_video_decoder_vtable {
    uint32_t struct_size;
    uint32_t abi_version;
    int32_t (*open)(const char *path, const otv_limits *limits, otv_decoder **out_decoder,
                    otv_info *out_info, char *error_out, uint32_t error_cap);
    void (*close)(otv_decoder **decoder);
    /* Seeks audio to target_us and video to the keyframe at or before video_target_us. */
    int32_t (*seek)(otv_decoder *decoder, int64_t target_us, int64_t video_target_us);
    /* Scales only *crop (or the whole frame when crop is NULL or crop->width == 0). */
    int32_t (*set_output_size)(otv_decoder *decoder, uint32_t width, uint32_t height,
                               uint32_t cover, const otv_region *crop);
    int32_t (*decode_frame)(otv_decoder *decoder, int64_t target_us, const uint8_t **out_rgba,
                            uint32_t *out_width, uint32_t *out_height, uint32_t *out_stride,
                            int64_t *out_pts_us, uint64_t *out_serial);
    int32_t (*read_audio)(otv_decoder *decoder, float *out_samples, uint32_t capacity_frames,
                          uint32_t *out_frames);
    const char *(*last_error)(const otv_decoder *decoder);
    const char *(*stream_error)(const otv_decoder *decoder, uint32_t audio_stream);
    uint64_t (*decoded_frames)(const otv_decoder *decoder);
    /* A nonzero value makes decode_frame return OTV_CANCELLED until cleared. */
    void (*cancel)(otv_decoder *decoder, uint32_t cancel);
} ot_video_decoder_vtable;

typedef const ot_video_decoder_vtable *(*ot_video_decoder_vtable_get_fn)(void);

#ifdef __cplusplus
}
#endif

#endif
