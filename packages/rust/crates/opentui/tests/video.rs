//! `VideoView` on the clips Core's and native code's video tests play. Playback follows the wall clock, so these tests
//! sleep in real time and tick the app's manual clock as a running app's loop would. A native library built without
//! FFmpeg cannot decode video: each test then prints SKIP and passes.

use opentui::Status;
use opentui::prelude::*;
use opentui::testing::TestApp;
use opentui::widget::{Crop, ImageFit, VideoEvent, VideoInfo, VideoView};
use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// 160x90, 24 fps, 2 s, with an AAC track.
const WITH_AUDIO: &str = "testsrc-160x90-24fps-2s.mp4";
/// The same without audio, so playback never opens an audio device.
const SILENT: &str = "testsrc-160x90-24fps-2s-video-only.mp4";
/// Switches to 6000x5000 frames, which native code refuses to decode, at 1 s.
const SWITCH: &str = "resolution-switch-160x90-to-6000x5000.mp4";

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../core/src/tests/fixtures/video").join(name)
}

static DECODER_LOCK: Mutex<()> = Mutex::new(());

fn host_video_decoder() -> Option<PathBuf> {
    if let Ok(path) = std::env::var("OPENTUI_VIDEO_LIB_PATH")
        && !path.is_empty()
    {
        return Some(PathBuf::from(path));
    }
    let file = if cfg!(target_os = "macos") {
        "libopentui-video.dylib"
    } else if cfg!(target_os = "windows") {
        "opentui-video.dll"
    } else {
        "libopentui-video.so"
    };
    if let Ok(dir) = std::env::var("OPENTUI_LIB_DIR") {
        let candidate = PathBuf::from(dir).join(file);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let arch = if cfg!(target_arch = "x86_64") { "x86_64" } else { "aarch64" };
    let platform = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_env = "musl") {
        "linux-musl"
    } else {
        "linux"
    };
    let candidate = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../native/lib")
        .join(format!("{arch}-{platform}"))
        .join(file);
    candidate.is_file().then_some(candidate)
}

#[cfg(not(all(target_env = "musl", target_feature = "crt-static")))]
fn resolve_required_decoder(
    env_path: Option<&str>,
    allow_missing: bool,
) -> std::result::Result<Option<PathBuf>, String> {
    if let Some(path) = env_path.filter(|path| !path.is_empty()) {
        let candidate = PathBuf::from(path);
        return if candidate.is_file() {
            Ok(Some(candidate))
        } else {
            Err(format!("OPENTUI_VIDEO_LIB_PATH points to missing file: {}", candidate.display()))
        };
    }
    if let Some(candidate) = host_video_decoder() {
        return Ok(Some(candidate));
    }
    if allow_missing {
        return Ok(None);
    }
    Err("no libopentui-video plugin found; build packages/native, set OPENTUI_VIDEO_LIB_PATH, or set OPENTUI_ALLOW_MISSING_VIDEO_DECODER=1".into())
}

fn lock_decoder(load_ffmpeg: bool) -> MutexGuard<'static, ()> {
    let guard = DECODER_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    if load_ffmpeg {
        #[cfg(not(all(target_env = "musl", target_feature = "crt-static")))]
        {
            let env_path = std::env::var("OPENTUI_VIDEO_LIB_PATH").ok();
            let allow_missing = std::env::var("OPENTUI_ALLOW_MISSING_VIDEO_DECODER").as_deref() == Ok("1");
            if let Some(path) =
                resolve_required_decoder(env_path.as_deref(), allow_missing).unwrap_or_else(|msg| panic!("{msg}"))
            {
                // SAFETY: built by this workspace or explicitly supplied via OPENTUI_VIDEO_LIB_PATH.
                unsafe { opentui::load_video_decoder(&path) }
                    .unwrap_or_else(|err| panic!("failed to load {}: {err}", path.display()));
            }
        }
    } else {
        // SAFETY: null clears the active decoder without dereferencing any pointer.
        unsafe { opentui::register_video_decoder(std::ptr::null()) }.unwrap();
    }
    guard
}

/// Opens a fixture, or returns `None` when no video decoder library is available on this host.
fn open(video: &VideoView, name: &str) -> Option<VideoInfo> {
    match video.open(fixture(name)) {
        Ok(info) => Some(info),
        Err(error) if video.last_error().is_some_and(|detail| detail.contains("unavailable")) => {
            eprintln!("SKIP: {error}: this native library was built without FFmpeg");
            None
        }
        Err(error) => panic!("{error}: {:?}", video.last_error()),
    }
}

fn video(app: &TestApp) -> (VideoView, Rc<RefCell<Vec<VideoEvent>>>) {
    let events = Rc::new(RefCell::new(Vec::new()));
    let video = VideoView::new(app).size(20, 6).on_event({
        let events = events.clone();
        move |_cx, event| events.borrow_mut().push(event.clone())
    });
    app.root().add(&video);
    (video, events)
}

/// Paints and lets real time pass, as a running app does, until `done` holds, for at most ten seconds; the first paint
/// follows play() at once.
fn play_until(app: &TestApp, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < deadline, "playback did not get there in time");
        app.advance(Duration::from_millis(10));
        app.render();
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn times(events: &[VideoEvent]) -> usize {
    events.iter().filter(|event| matches!(event, VideoEvent::Time(_))).count()
}

#[test]
fn opening_reports_metadata_and_paints_the_first_frame_while_paused() {
    let _decoder = lock_decoder(true);
    let app = TestApp::new(20, 6);
    let (video, events) = video(&app);
    let corner = Crop { left: 0, top: 0, width: 16, height: 9 };
    let Some(info) = open(&video.audio(false).crop(Some(corner)), WITH_AUDIO) else { return };
    // Without audio playback opens no device, and the file still reports its track.
    assert_eq!((info.width, info.height, info.fps, info.has_audio), (160, 90, 24.0, true));
    assert!(info.duration > Duration::from_millis(1900), "{:?}", info.duration);
    assert_eq!(video.info(), Some(info));
    assert!(!open(&video, SILENT).unwrap().has_audio);
    assert!(!video.is_playing());
    // Painting decodes a frame; a paused video gets no ticks.
    play_until(&app, || video.state().unwrap().has_frame);
    app.advance(Duration::from_secs(1));
    assert_eq!(*events.borrow(), []);
    // In a tall node, Contain leaves rows above and below the frame empty, and Fill stretches it over all of them.
    let painted = |fit| {
        video.size(4, 6).fit(fit);
        app.render();
        let capture = app.render();
        capture.cells.iter().filter(|cell| cell.symbol != " " || cell.bg != app.theme().background).count()
    };
    assert_eq!((painted(ImageFit::Fill), painted(ImageFit::Contain) < 24), (24, true));
    // Core's `crop`, in video pixels, set before the file opened: a corner of the paused frame fills the view, one
    // outside the frame keeps it, and `None` shows the whole frame again.
    let cells = || app.render().cells.iter().map(|cell| cell.bg).collect::<Vec<_>>();
    let corner_cells = cells();
    video.crop(Some(Crop { left: 145, ..corner }));
    assert_eq!(cells(), corner_cells);
    video.crop(None);
    assert_ne!(cells(), corner_cells);
}

#[test]
fn playing_ticks_at_max_fps_until_paused() {
    let _decoder = lock_decoder(true);
    let app = TestApp::new(20, 6);
    let (video, events) = video(&app);
    if open(&video, SILENT).is_none() {
        return;
    }
    // Options out of range are ignored or clamped instead of failing.
    video.volume(-1.0).volume(f32::NAN).volume(0.0).muted(true).av_sync_offset(100_000).max_fps(0).max_fps(200);
    video.av_sync_offset(0);
    video.toggle();
    video.play();
    assert_eq!(*events.borrow(), [VideoEvent::Play], "a second play starts nothing");
    assert!(video.is_playing());
    // Setting the same rate again keeps the tick's schedule.
    for _ in 0..25 {
        video.max_fps(10);
        app.advance(Duration::from_millis(40));
    }
    assert_eq!(times(&events.borrow()), 10, "one tick per frame at 10 fps");
    video.max_fps(20);
    app.advance(Duration::from_secs(1));
    assert_eq!(times(&events.borrow()), 30, "a new rate takes effect while playing");
    // Live option changes send only themselves; a volume change keeps the frames coming. Looping keeps the clip from
    // ending, however slowly a loaded machine decodes it.
    video.looping(true);
    let (mut frames, deadline) = (std::collections::HashSet::new(), Instant::now() + Duration::from_secs(10));
    for step in 0.. {
        if frames.len() > 5 {
            break;
        }
        assert!(Instant::now() < deadline, "{} distinct frames", frames.len());
        video.volume(if step % 2 == 0 { 0.5 } else { 1.0 });
        std::thread::sleep(Duration::from_millis(15));
        app.advance(Duration::from_millis(15));
        frames.insert(format!("{:?}", app.render().cells));
    }
    app.try_render().unwrap();
    events.borrow_mut().clear();
    video.pause();
    let position = video.state().unwrap().current_time;
    assert_eq!(*events.borrow(), [VideoEvent::Pause, VideoEvent::Time(position)]);
    assert!(!video.is_playing());
    // Real time for a decoder that kept running to show itself; a longer wait only makes the check stricter.
    std::thread::sleep(Duration::from_millis(40));
    app.advance(Duration::from_secs(1));
    assert_eq!(events.borrow().len(), 2, "no ticks while paused");
    assert_eq!(video.state().unwrap().current_time, position);
}

#[test]
fn seeks_clamp_and_playback_reports_its_end_and_failures_drawn_or_not() {
    let _decoder = lock_decoder(true);
    let app = TestApp::new(20, 6);
    let (video, events) = video(&app);
    let Some(info) = open(&video, SILENT) else { return };
    video.seek(Duration::from_secs(1));
    video.seek(Duration::from_secs(60));
    let expected = [
        VideoEvent::Seek(Duration::from_secs(1)),
        VideoEvent::Time(Duration::from_secs(1)),
        VideoEvent::Seek(info.duration),
        VideoEvent::Time(info.duration),
    ];
    assert_eq!(*events.borrow(), expected, "past the end clamps");
    for (name, visible, from, last) in [
        (SILENT, false, info.duration - Duration::from_millis(30), VideoEvent::Ended),
        (SILENT, false, info.duration, VideoEvent::Ended),
        (
            SWITCH,
            true,
            Duration::from_millis(950),
            VideoEvent::Error("video frame 6000x5000 exceeds the image limits".into()),
        ),
    ] {
        open(&video.visible(visible), name).unwrap();
        video.play();
        video.seek(from);
        events.borrow_mut().clear();
        play_until(&app, || events.borrow().iter().any(|event| !matches!(event, VideoEvent::Time(_))));
        assert_eq!(events.borrow().last(), Some(&last), "{name}");
        assert!(!video.is_playing(), "{name}");
        let count = events.borrow().len();
        app.advance(Duration::from_secs(1));
        assert_eq!(events.borrow().len(), count, "{name}: no ticks once stopped");
    }
}

#[test]
fn events_that_a_handler_made_stale_are_not_sent() {
    let _decoder = lock_decoder(true);
    let app = TestApp::new(20, 6);
    let (video, events) = video(&app);
    let Some(info) = open(&video, SILENT) else { return };
    let restarted = Rc::new(std::cell::Cell::new(false));
    video.on_event({
        let (video, restarted) = (video.clone(), restarted.clone());
        move |_cx, event| match event {
            VideoEvent::Time(time) if *time == info.duration && !restarted.replace(true) => {
                video.seek(Duration::ZERO);
                video.play();
            }
            VideoEvent::Pause => video.seek(Duration::ZERO),
            _ => {}
        }
    });
    video.seek(info.duration - Duration::from_millis(30));
    video.play();
    play_until(&app, || restarted.get());
    // A handler restarted the video at its end, so the end is not reported.
    assert!(!events.borrow().contains(&VideoEvent::Ended), "{:?}", events.borrow());
    assert!(video.is_playing());
    // A handler rewound at the pause, so the paused position is not reported after the rewind.
    events.borrow_mut().clear();
    video.pause();
    let rewound = [VideoEvent::Pause, VideoEvent::Seek(Duration::ZERO), VideoEvent::Time(Duration::ZERO)];
    assert_eq!(*events.borrow(), rewound);
}

#[test]
fn looping_wraps_and_autoplay_plays_each_file() {
    let _decoder = lock_decoder(true);
    let app = TestApp::new(20, 6);
    let (video, events) = video(&app);
    let Some(info) = open(&video.autoplay(true), SILENT) else { return };
    assert_eq!(*events.borrow(), [VideoEvent::Play]);
    video.looping(true);
    video.seek(info.duration - Duration::from_millis(30));
    play_until(&app, || video.state().unwrap().current_time < Duration::from_millis(500));
    assert!(video.is_playing());
    assert!(!events.borrow().contains(&VideoEvent::Ended));
}

#[test]
fn failed_opens_return_the_detail_and_play_waits_for_the_next_file() {
    let _decoder = lock_decoder(true);
    let app = TestApp::new(20, 6);
    let (video, events) = video(&app);
    if open(&video, SILENT).is_none() {
        return;
    }
    // A path native code cannot take fails before the open file closes, which keeps playing.
    video.play();
    let invalid = |path: &std::path::Path| video.open(path).unwrap_err().status();
    assert_eq!(invalid("".as_ref()), Some(Status::InvalidArgument));
    #[cfg(unix)]
    assert_eq!(
        invalid(<std::ffi::OsStr as std::os::unix::ffi::OsStrExt>::from_bytes(b"\xff.mp4").as_ref()),
        Some(Status::InvalidArgument)
    );
    assert!(video.is_playing());
    app.try_render().unwrap();
    video.pause();
    events.borrow_mut().clear();

    let error = video.open(fixture("missing.mp4")).unwrap_err();
    assert_eq!(error.status(), Some(Status::VideoFailed));
    assert!(video.last_error().is_some());
    assert_eq!((video.info(), video.state()), (None, None));
    // A failed open stops playback; the app keeps running.
    video.play();
    assert!(video.open(fixture("missing.mp4")).is_err());
    assert!(!video.is_playing());
    app.try_render().unwrap();

    // Play before a file opens, and a close, carry playback over to the next file; a pause cancels it.
    video.toggle();
    video.toggle();
    assert!(!video.is_playing());
    video.play();
    assert!(video.is_playing());
    open(&video, SILENT).unwrap();
    assert_eq!(*events.borrow(), [VideoEvent::Play]);
    video.close();
    assert_eq!((video.info(), video.is_playing()), (None, true));
    events.borrow_mut().clear();
    app.advance(Duration::from_secs(1));
    assert_eq!(*events.borrow(), [], "no ticks without a file");
    open(&video, SILENT).unwrap();
    assert_eq!(*events.borrow(), [VideoEvent::Play]);
    // Changing audio reopens the file from its start, playing on.
    video.seek(Duration::from_secs(1));
    video.audio(false);
    assert!(video.is_playing());
    assert!(video.state().unwrap().current_time < Duration::from_secs(1));
}

/// FFmpeg's number scanning brings MinGW's into the Windows static library. A program whose C code calls the C
/// runtime's `strtod` must still link with it: on x64 MSVC with the static C runtime, `strtold` was defined twice.
#[test]
fn links_beside_the_c_runtime_strtod() {
    unsafe extern "C" {
        fn strtod(text: *const std::ffi::c_char, end: *mut *mut std::ffi::c_char) -> f64;
    }
    // SAFETY: a NUL-terminated string and no end pointer.
    assert_eq!(unsafe { strtod(c"2.5".as_ptr(), std::ptr::null_mut()) }, 2.5);
}

#[test]
fn reports_unavailable_without_decoder_and_rejects_bad_paths() {
    let _decoder = lock_decoder(false);
    let app = TestApp::new(20, 6);
    let (video, _events) = video(&app);
    let err = video.open(fixture(SILENT)).unwrap_err();
    assert_eq!(err.status(), Some(Status::VideoFailed));
    assert!(video.last_error().is_some_and(|detail| detail.contains("unavailable")));
    // SAFETY: empty, interior-NUL, and nonexistent paths cannot open a shared library.
    unsafe {
        assert_eq!(opentui::load_video_decoder("").unwrap_err().status(), Some(Status::InvalidArgument));
        assert_eq!(opentui::load_video_decoder("/tmp/a\0b").unwrap_err().status(), Some(Status::InvalidArgument));
        assert_eq!(
            opentui::load_video_decoder("/nonexistent/libopentui-video.so").unwrap_err().status(),
            Some(Status::VideoFailed)
        );
    }
    #[cfg(unix)]
    {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt;
        // Non-UTF-8 Unix paths reach the loader instead of failing UTF-8 validation.
        let non_utf8 = OsStr::from_bytes(b"/nonexistent/libopentui-video-\xff.so");
        // SAFETY: nonexistent path cannot open a shared library.
        assert_eq!(unsafe { opentui::load_video_decoder(non_utf8) }.unwrap_err().status(), Some(Status::VideoFailed));
    }
    #[cfg(not(all(target_env = "musl", target_feature = "crt-static")))]
    {
        assert!(resolve_required_decoder(Some("/nonexistent/libopentui-video.so"), true).is_err());
    }
    #[repr(C, align(8))]
    struct BadHeader([u32; 2]);
    let bad_ver = BadHeader([88, 99]);
    // SAFETY: aligned 8-byte header with struct_size=88 and unsupported abi_version; native stops at abi_version.
    assert_eq!(
        unsafe { opentui::register_video_decoder((&raw const bad_ver).cast()) }.unwrap_err().status(),
        Some(Status::UnsupportedVersion)
    );
    // SAFETY: unaligned non-null pointer; native checks alignment before dereferencing.
    assert_eq!(
        unsafe { opentui::register_video_decoder((&raw const bad_ver).cast::<u8>().add(4).cast()) }
            .unwrap_err()
            .status(),
        Some(Status::InvalidArgument)
    );
}
