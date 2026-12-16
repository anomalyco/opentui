#define MINIAUDIO_IMPLEMENTATION

#if defined(__linux__)
#define MA_ENABLE_ONLY_SPECIFIC_BACKENDS
#define MA_ENABLE_ALSA
#define MA_ENABLE_PULSEAUDIO
#endif

#if defined(__APPLE__)
#define MA_ENABLE_ONLY_SPECIFIC_BACKENDS
#define MA_ENABLE_COREAUDIO
#endif

#if defined(_WIN32)
#define MA_ENABLE_ONLY_SPECIFIC_BACKENDS
#define MA_ENABLE_WASAPI
#define MA_ENABLE_DSOUND
#define MA_ENABLE_WINMM
#endif

#include "vendor/miniaudio/miniaudio.h"

#if defined(MA_HAS_ALSA) && !defined(MA_NO_RUNTIME_LINKING)
static void ot_alsa_error_ignore(const char* file, int line, const char* function, int err, const char* fmt, ...) {}

/* libasound writes its errors to stderr, over the app's screen; the audio calls report each failure as a status.
   The handler is process-wide in libasound, so it is set only once this context has loaded ALSA. */
__attribute__((visibility("hidden"))) void ot_audio_quiet_alsa(ma_context* context)
{
    ma_proc set = context->backend != ma_backend_alsa ? NULL :
        ma_dlsym(ma_context_get_log(context), context->alsa.asoundSO, "snd_lib_error_set_handler");
    if (set != NULL) ((int (*)(void (*)(const char*, int, const char*, int, const char*, ...)))set)(ot_alsa_error_ignore);
}
#endif
