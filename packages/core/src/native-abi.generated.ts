// Generated from packages/native/include/opentui.h and scripts/native-abi-pointers.ts.
// Run `bun run generate:abi` in packages/core. Do not edit.
// Inspect audit input: bun scripts/native-abi.ts --audit
// ABI audit SHA-256: 3b0bdefe63413ab4d8f872056835c70172d94b1f6f7bda32df634f13451cd932

export const OT_CONTEXT_ABI_VERSION = 2
export const OT_OK = 0
export const OT_INVALID_ARGUMENT = -1
export const OT_UNSUPPORTED_VERSION = -2
export const OT_OUT_OF_MEMORY = -3
export const OT_WRONG_THREAD = -4
export const OT_INTERNAL_ERROR = -5
export const OT_CONTEXT_BUSY = -6
export const OT_WRONG_CONTEXT = -7
export const OT_WRONG_KIND = -8
export const OT_STALE_HANDLE = -9
export const OT_WRONG_SESSION = -10
export const OT_OUTPUT_BACKPRESSURE = -11
export const OT_SESSION_CLOSED = -12
export const OT_OUTPUT_BUSY = -13
export const OT_STALE_OUTPUT = -14
export const OT_OUTPUT_FAILED = -15
export const OT_OBJECT_LIMIT = -16
export const OT_RENDERER_ATTACHED = -17
export const OT_RENDERER_NOT_ATTACHED = -18
export const OT_INVALID_PHASE = -19
export const OT_CONTROL_PACKET_LIMIT = -20
export const OT_LEASE_LIMIT = -21
export const OT_LEASE_BYTES_LIMIT = -22
export const OT_STALE_LEASE = -23
export const OT_UNSUPPORTED_RESOURCE = -24
export const OT_STALE_FRAME = -25
export const OT_LAYOUT_LIMIT = -26
export const OT_FRAME_BUSY = -27
export const OT_FRAME_REQUEST_LIMIT = -28
export const OT_IMAGE_UNSUPPORTED_FORMAT = -40
export const OT_IMAGE_UNSUPPORTED_COLOR_SPACE = -41
export const OT_IMAGE_MALFORMED_DATA = -42
export const OT_IMAGE_DIMENSION_LIMIT = -43
export const OT_IMAGE_MEMORY_LIMIT = -44
export const OT_IMAGE_OUTPUT_TOO_SMALL = -45
export const OT_IMAGE_UNSUPPORTED_FEATURE = -46
export const OT_IMAGE_BUSY = -47
export const OT_VIDEO_FAILED = -60
export const OT_AUDIO_DECODE_FAILED = -61
export const OT_AUDIO_DEVICE_FAILED = -62
export const OT_SCENE_ROOT = 0
export const OT_SCENE_BOX = 1
export const OT_SCENE_TEXT = 2
export const OT_SCENE_SLIDER = 3
export const OT_SCENE_ARROW = 4
export const OT_SCENE_EDITOR = 5
export const OT_SCENE_CUSTOM = 6
export const OT_SCENE_TEXT_VIEW = 7
export const OT_SCENE_IMAGE = 8
export const OT_SCENE_VIDEO = 9
export const OT_SCENE_WRAP_NONE = 0
export const OT_SCENE_WRAP_CHAR = 1
export const OT_SCENE_WRAP_WORD = 2
export const OT_SCENE_ALIGN_LEFT = 0
export const OT_SCENE_ALIGN_CENTER = 1
export const OT_SCENE_ALIGN_RIGHT = 2
export const OT_STYLE_ENUM = 0
export const OT_STYLE_FLOAT = 1
export const OT_STYLE_VALUE = 2
export const OT_STYLE_BORDER = 3
export const OT_STYLE_DIMENSION = 4
export const OT_STYLE_BORDER_WIDTH = 0
export const OT_STYLE_FLAGS_NONE = 0
export const OT_STYLE_DISABLE_FLEX_SHRINK = 1
export const OT_STYLE_CONTENT = 2
export const OT_STYLE_ENUM_DIRECTION = 0
export const OT_STYLE_ENUM_FLEX_DIRECTION = 1
export const OT_STYLE_ENUM_JUSTIFY_CONTENT = 2
export const OT_STYLE_ENUM_ALIGN_CONTENT = 3
export const OT_STYLE_ENUM_ALIGN_ITEMS = 4
export const OT_STYLE_ENUM_ALIGN_SELF = 5
export const OT_STYLE_ENUM_POSITION_TYPE = 6
export const OT_STYLE_ENUM_FLEX_WRAP = 7
export const OT_STYLE_ENUM_OVERFLOW = 8
export const OT_STYLE_ENUM_DISPLAY = 9
export const OT_STYLE_ENUM_BOX_SIZING = 10
export const OT_STYLE_ENUM_LAYOUT_MODE = 11
export const OT_STYLE_FLOAT_FLEX = 0
export const OT_STYLE_FLOAT_FLEX_GROW = 1
export const OT_STYLE_FLOAT_FLEX_SHRINK = 2
export const OT_STYLE_FLOAT_ASPECT_RATIO = 3
export const OT_STYLE_VALUE_WIDTH = 0
export const OT_STYLE_VALUE_HEIGHT = 1
export const OT_STYLE_VALUE_MIN_WIDTH = 2
export const OT_STYLE_VALUE_MIN_HEIGHT = 3
export const OT_STYLE_VALUE_MAX_WIDTH = 4
export const OT_STYLE_VALUE_MAX_HEIGHT = 5
export const OT_STYLE_VALUE_FLEX_BASIS = 6
export const OT_STYLE_VALUE_MARGIN = 7
export const OT_STYLE_VALUE_PADDING = 8
export const OT_STYLE_VALUE_POSITION = 9
export const OT_STYLE_VALUE_GAP = 10
export const OT_DIMENSION_WIDTH = 0
export const OT_DIMENSION_HEIGHT = 1
export const OT_UNIT_UNDEFINED = 0
export const OT_UNIT_POINT = 1
export const OT_UNIT_PERCENT = 2
export const OT_UNIT_AUTO = 3
export const OT_EDGE_NONE = 0
export const OT_EDGE_LEFT = 0
export const OT_EDGE_TOP = 1
export const OT_EDGE_RIGHT = 2
export const OT_EDGE_BOTTOM = 3
export const OT_EDGE_START = 4
export const OT_EDGE_END = 5
export const OT_EDGE_HORIZONTAL = 6
export const OT_EDGE_VERTICAL = 7
export const OT_EDGE_ALL = 8
export const OT_GUTTER_COLUMN = 0
export const OT_GUTTER_ROW = 1
export const OT_GUTTER_ALL = 2
export const OT_DIRECTION_INHERIT = 0
export const OT_DIRECTION_LTR = 1
export const OT_DIRECTION_RTL = 2
export const OT_FLEX_DIRECTION_COLUMN = 0
export const OT_FLEX_DIRECTION_COLUMN_REVERSE = 1
export const OT_FLEX_DIRECTION_ROW = 2
export const OT_FLEX_DIRECTION_ROW_REVERSE = 3
export const OT_JUSTIFY_FLEX_START = 0
export const OT_JUSTIFY_CENTER = 1
export const OT_JUSTIFY_FLEX_END = 2
export const OT_JUSTIFY_SPACE_BETWEEN = 3
export const OT_JUSTIFY_SPACE_AROUND = 4
export const OT_JUSTIFY_SPACE_EVENLY = 5
export const OT_ALIGN_AUTO = 0
export const OT_ALIGN_FLEX_START = 1
export const OT_ALIGN_CENTER = 2
export const OT_ALIGN_FLEX_END = 3
export const OT_ALIGN_STRETCH = 4
export const OT_ALIGN_BASELINE = 5
export const OT_ALIGN_SPACE_BETWEEN = 6
export const OT_ALIGN_SPACE_AROUND = 7
export const OT_ALIGN_SPACE_EVENLY = 8
export const OT_POSITION_STATIC = 0
export const OT_POSITION_RELATIVE = 1
export const OT_POSITION_ABSOLUTE = 2
export const OT_FLEX_WRAP_NONE = 0
export const OT_FLEX_WRAP_WRAP = 1
export const OT_FLEX_WRAP_REVERSE = 2
export const OT_OVERFLOW_VISIBLE = 0
export const OT_OVERFLOW_HIDDEN = 1
export const OT_OVERFLOW_SCROLL = 2
export const OT_DISPLAY_FLEX = 0
export const OT_DISPLAY_NONE = 1
export const OT_BOX_SIZING_BORDER_BOX = 0
export const OT_BOX_SIZING_CONTENT_BOX = 1
export const OT_LAYOUT_MODE_FLEX = 0
export const OT_LAYOUT_MODE_LIST = 1
export const OT_DISPLAY_CONTENTS = 2
export const OT_YOGA_ERRATA_NONE = 0
export const OT_YOGA_ERRATA_STRETCH_FLEX_BASIS = 1
export const OT_YOGA_ERRATA_ABSOLUTE_POSITION_WITHOUT_INSETS_EXCLUDES_PADDING = 2
export const OT_YOGA_ERRATA_ABSOLUTE_PERCENT_AGAINST_INNER_SIZE = 4
export const OT_YOGA_ERRATA_ALL = 2147483647
export const OT_YOGA_ERRATA_CLASSIC = 2147483646
export const OT_YOGA_EXPERIMENTAL_FEATURE_WEB_FLEX_BASIS = 0
export const OT_YOGA_LOG_LEVEL_ERROR = 0
export const OT_YOGA_LOG_LEVEL_WARN = 1
export const OT_YOGA_LOG_LEVEL_INFO = 2
export const OT_YOGA_LOG_LEVEL_DEBUG = 3
export const OT_YOGA_LOG_LEVEL_VERBOSE = 4
export const OT_YOGA_LOG_LEVEL_FATAL = 5
export const OT_YOGA_NODE_TYPE_DEFAULT = 0
export const OT_YOGA_NODE_TYPE_TEXT = 1
export const OT_STYLE_ENUM_DIRECTION_MAX = 2
export const OT_STYLE_ENUM_FLEX_DIRECTION_MAX = 3
export const OT_STYLE_ENUM_JUSTIFY_CONTENT_MAX = 5
export const OT_STYLE_ENUM_ALIGN_CONTENT_MAX = 8
export const OT_STYLE_ENUM_ALIGN_ITEMS_MAX = 8
export const OT_STYLE_ENUM_ALIGN_SELF_MAX = 8
export const OT_STYLE_ENUM_POSITION_TYPE_MAX = 2
export const OT_STYLE_ENUM_FLEX_WRAP_MAX = 2
export const OT_STYLE_ENUM_OVERFLOW_MAX = 2
export const OT_STYLE_ENUM_DISPLAY_MAX = 1
export const OT_STYLE_ENUM_BOX_SIZING_MAX = 1
export const OT_STYLE_ENUM_LAYOUT_MODE_MAX = 1
export const OT_MEASURE_UNDEFINED = 0
export const OT_MEASURE_EXACTLY = 1
export const OT_MEASURE_AT_MOST = 2
export const OT_LAYOUT_PUBLIC = 0
export const OT_LAYOUT_YOGA = 1
export const OT_LAYOUT_PAINT = 2
export const OT_LAYOUT_CONTENT = 3
export const OT_BORDER_NONE = 0
export const OT_BORDER_LEFT = 1
export const OT_BORDER_BOTTOM = 2
export const OT_BORDER_RIGHT = 4
export const OT_BORDER_TOP = 8
export const OT_BORDER_ALL = 15
export const OT_BORDER_SINGLE = 0
export const OT_BORDER_DOUBLE = 1
export const OT_BORDER_ROUNDED = 2
export const OT_BORDER_HEAVY = 3
export const OT_COLOR_RGB = 0
export const OT_COLOR_INDEXED = 1
export const OT_COLOR_DEFAULT = 2
export const OT_COLOR_CHANNEL_MASK = 255
export const OT_COLOR_META_SHIFT = 8
export const OT_COLOR_ANSI_0 = 0
export const OT_COLOR_ANSI_1 = 8388608
export const OT_COLOR_ANSI_2 = 32768
export const OT_COLOR_ANSI_3 = 8421376
export const OT_COLOR_ANSI_4 = 128
export const OT_COLOR_ANSI_5 = 8388736
export const OT_COLOR_ANSI_6 = 32896
export const OT_COLOR_ANSI_7 = 12632256
export const OT_COLOR_ANSI_8 = 8421504
export const OT_COLOR_ANSI_9 = 16711680
export const OT_COLOR_ANSI_10 = 65280
export const OT_COLOR_ANSI_11 = 16776960
export const OT_COLOR_ANSI_12 = 255
export const OT_COLOR_ANSI_13 = 16711935
export const OT_COLOR_ANSI_14 = 65535
export const OT_COLOR_ANSI_15 = 16777215
export const OT_COLOR_CUBE_BASE = 55
export const OT_COLOR_CUBE_STEP = 40
export const OT_COLOR_GRAY_BASE = 8
export const OT_COLOR_GRAY_STEP = 10
export const OT_ATTR_BOLD = 1
export const OT_ATTR_DIM = 2
export const OT_ATTR_ITALIC = 4
export const OT_ATTR_UNDERLINE = 8
export const OT_ATTR_BLINK = 16
export const OT_ATTR_INVERSE = 32
export const OT_ATTR_HIDDEN = 64
export const OT_ATTR_STRIKETHROUGH = 128
export const OT_ATTR_BASE_MASK = 255
export const OT_ATTR_LINK_SHIFT = 8
export const OT_ATTR_LINK_MASK = 16777215
export const OT_SCENE_TEXT_SELECTION_RESET = 0
export const OT_SCENE_TEXT_SELECTION_SET = 1
export const OT_SCENE_TEXT_SELECTION_UPDATE = 2
export const OT_SCENE_TEXT_SELECTION_COLORS = 3
export const OT_SCENE_TEXT_SELECTION_CELL = 0
export const OT_SCENE_TEXT_SELECTION_WORD = 1
export const OT_SCENE_TEXT_SELECTION_LINE = 2
export const OT_SCENE_TEXT_SELECTION_BACKGROUND = 1
export const OT_SCENE_TEXT_SELECTION_FOREGROUND = 2
export const OT_SCENE_TEXT_FOREGROUND = 1
export const OT_SCENE_TEXT_BACKGROUND = 2
export const OT_SCENE_TEXT_LINK = 4
export const OT_SCENE_MUTATIONS_MAX = 4096
export const OT_SCENE_FULL_PATH_FORCED = 1
export const OT_SCENE_FULL_PATH_SCREEN = 2
export const OT_SCENE_FULL_PATH_IMAGES = 4
export const OT_SCENE_FULL_PATH_TAINTED = 8
export const OT_SCENE_FULL_PATH_UNRETAINED = 16
export const OT_SCENE_FULL_PATH_OPTIONS = 32
export const OT_SCENE_FULL_PATH_NON_LOCAL = 64
export const OT_CURSOR_STYLE_BLOCK = 0
export const OT_CURSOR_STYLE_LINE = 1
export const OT_CURSOR_STYLE_UNDERLINE = 2
export const OT_CURSOR_STYLE_DEFAULT = 3
export const OT_SCENE_HOOK_UPDATE = 1
export const OT_SCENE_HOOK_RESIZE = 2
export const OT_SCENE_HOOK_LAYOUT_CHANGED = 4
export const OT_SCENE_HOOK_RENDER_BEFORE = 8
export const OT_SCENE_HOOK_RENDER_AFTER = 16
export const OT_SCENE_HOOK_RENDER_SELF = 32
export const OT_SCENE_HOOK_IDLE_UPDATE = 64
export const OT_SCENE_HOOK_SCROLL = 128
export const OT_SCENE_FRAME_DONE = 0
export const OT_SCENE_FRAME_UPDATE = 1
export const OT_SCENE_FRAME_RESIZE = 2
export const OT_SCENE_FRAME_LAYOUT_CHANGED = 3
export const OT_SCENE_FRAME_RECORD = 4
export const OT_SCENE_FRAME_SCROLL = 5
export const OT_SCENE_GEOMETRY_PAINT = 1
export const OT_SCENE_GEOMETRY_PUBLIC = 2
export const OT_SCENE_PROPERTY_Z_INDEX = 1
export const OT_SCENE_PROPERTY_OPACITY = 2
export const OT_SCENE_PROPERTY_TRANSLATE_X = 4
export const OT_SCENE_PROPERTY_TRANSLATE_Y = 8
export const OT_SCENE_PROPERTY_BORDER = 16
export const OT_SCENE_PROPERTY_SHOULD_FILL = 32
export const OT_SCENE_PROPERTY_BACKGROUND = 64
export const OT_SCENE_PROPERTY_BORDER_COLOR = 128
export const OT_SCENE_PROPERTY_BORDER_STYLE = 256
export const OT_SCENE_PROPERTY_FOCUSABLE = 512
export const OT_SCENE_PROPERTY_FOCUSED_BORDER_COLOR = 1024
export const OT_SCENE_PROPERTY_STYLE = 2048
export const OT_SCENE_PROPERTY_RESET_BORDER_CHARACTERS = 4096
export const OT_SCENE_PROPERTY_RECORD_MAX = 88
export const OT_SCENE_PROPERTY_BYTES_MAX = 360448
export const OT_SCENE_SCROLL_X = 1
export const OT_SCENE_SCROLL_Y = 2
export const OT_SCENE_SCROLL_FOLLOW_NONE = 0
export const OT_SCENE_SCROLL_FOLLOW_TOP = 1
export const OT_SCENE_SCROLL_FOLLOW_BOTTOM = 2
export const OT_SCENE_SCROLL_FOLLOW_LEFT = 3
export const OT_SCENE_SCROLL_FOLLOW_RIGHT = 4
export const OT_SCENE_SCROLL_FILL_WRAPPER = 1
export const OT_SCENE_SCROLL_FILL_VIEWPORT = 2
export const OT_SCENE_SCROLL_FILL_CONTENT = 4
export const OT_SCENE_SCROLL_BAR_AUTO = 0
export const OT_SCENE_SCROLL_BAR_ALWAYS = 1
export const OT_SCENE_SCROLL_BAR_NEVER = 2
export const OT_SCENE_SCROLL_BAR_INSET = 0
export const OT_SCENE_SCROLL_BAR_OVERLAY = 1
export const OT_SCENE_SCROLL_RELATIVE_X = 1
export const OT_SCENE_SCROLL_RELATIVE_Y = 2
export const OT_SCENE_SCROLL_REAPPLY = 4
export const OT_SCENE_SCROLL_REQUEST_INTO_VIEW = 0
export const OT_SCENE_SCROLL_REQUEST_ANCHOR = 1
export const OT_SCENE_SCROLL_REQUEST_LAYOUT = 2
export const OT_SCENE_SCROLL_ALIGN_NEAREST = 0
export const OT_SCENE_SCROLL_ALIGN_START = 1
export const OT_SCENE_SCROLL_ALIGN_END = 2
export const OT_SCENE_SCROLL_PADDING_MAX = 65535
export const OT_SCENE_SCROLL_CHANGED_OFFSET_X = 1
export const OT_SCENE_SCROLL_CHANGED_OFFSET_Y = 2
export const OT_SCENE_SCROLL_CHANGED_CONTENT = 4
export const OT_SCENE_SCROLL_CHANGED_VIEWPORT = 8
export const OT_SCENE_SCROLL_CHANGED_LAYOUT = 16
export const OT_SCENE_DEBUG_FULL_FRAME = 1
export const OT_SCENE_DEBUG_VERIFY = 2
export const OT_SESSION_OPEN = 0
export const OT_SESSION_CLOSING = 1
export const OT_SESSION_CLOSED_STATE = 2
export const OT_SESSION_FAILED = 3
export const OT_SESSION_CANCELLED_STATE = 4
export const OT_SESSION_REMOTE_AUTO = 0
export const OT_SESSION_REMOTE_LOCAL = 1
export const OT_SESSION_REMOTE_REMOTE = 2
export const OT_SESSION_ENV_ENTRIES_MAX = 256
export const OT_SESSION_ENV_BYTES_MAX = 65536
export const OT_RENDER_PRESENTED = 0
export const OT_RENDER_PENDING = 1
export const OT_RENDER_SKIPPED = 2
export const OT_RENDER_FAILED = 3
export const OT_SPLIT_SNAPSHOTS_MAX = 64
export const OT_SESSION_BUFFER_CURRENT = 0
export const OT_SESSION_BUFFER_NEXT = 1
export const OT_WIDTH_METHOD_WCWIDTH = 0
export const OT_WIDTH_METHOD_UNICODE = 1
export const OT_WIDTH_METHOD_NO_ZWJ = 2
export const OT_WIDTH_METHOD_UNICODE_WIDE = 3
export const OT_BUFFER_RESPECT_ALPHA = 1
export const OT_EMBEDDED_TERMINAL_CURSOR_BAR = 0
export const OT_EMBEDDED_TERMINAL_CURSOR_BLOCK = 1
export const OT_EMBEDDED_TERMINAL_CURSOR_UNDERLINE = 2
export const OT_EMBEDDED_TERMINAL_CURSOR_BLOCK_HOLLOW = 3
export const OT_EMBEDDED_TERMINAL_MOD_SHIFT = 1
export const OT_EMBEDDED_TERMINAL_MOD_CTRL = 2
export const OT_EMBEDDED_TERMINAL_MOD_ALT = 4
export const OT_EMBEDDED_TERMINAL_MOD_SUPER = 8
export const OT_EMBEDDED_TERMINAL_MOD_CAPS_LOCK = 16
export const OT_EMBEDDED_TERMINAL_MOD_NUM_LOCK = 32
export const OT_EMBEDDED_TERMINAL_KEY_RELEASE = 0
export const OT_EMBEDDED_TERMINAL_KEY_PRESS = 1
export const OT_EMBEDDED_TERMINAL_KEY_REPEAT = 2
export const OT_EMBEDDED_TERMINAL_MOUSE_PRESS = 0
export const OT_EMBEDDED_TERMINAL_MOUSE_RELEASE = 1
export const OT_EMBEDDED_TERMINAL_MOUSE_MOTION = 2
export const OT_EMBEDDED_TERMINAL_BUTTON_NONE = -1
export const OT_EMBEDDED_TERMINAL_BUTTON_UNKNOWN = 0
export const OT_EMBEDDED_TERMINAL_BUTTON_LEFT = 1
export const OT_EMBEDDED_TERMINAL_BUTTON_RIGHT = 2
export const OT_EMBEDDED_TERMINAL_BUTTON_MIDDLE = 3
export const OT_EMBEDDED_TERMINAL_BUTTON_FOUR = 4
export const OT_EMBEDDED_TERMINAL_BUTTON_FIVE = 5
export const OT_EMBEDDED_TERMINAL_BUTTON_SIX = 6
export const OT_EMBEDDED_TERMINAL_BUTTON_SEVEN = 7
export const OT_EMBEDDED_TERMINAL_INPUT_BYTES_MAX = 1048576
export const OT_EMBEDDED_TERMINAL_DEFAULT_COLOR = 16777216
export const OT_EMBEDDED_TERMINAL_INVALIDATE = 0
export const OT_EMBEDDED_TERMINAL_SCROLL = 1
export const OT_EMBEDDED_TERMINAL_CLEAR_SELECTION = 2
export const OT_EMBEDDED_TERMINAL_SET_TRANSPARENT_BACKGROUND = 3
export const OT_EMBEDDED_TERMINAL_RESPONSE_BYTES_MAX = 1048576
export const OT_EDIT_BUFFER_FOLLOW_SESSION_WIDTH = 1
export const OT_EDIT_CURSOR_CHANGED = 1
export const OT_EDIT_CONTENT_CHANGED = 2
export const OT_EDIT_HISTORY_CURSOR_CHANGED = 4
export const OT_MOUSE_POINTER_AUTO = 0
export const OT_MOUSE_POINTER_DEFAULT = 1
export const OT_MOUSE_POINTER_NONE = 2
export const OT_MOUSE_POINTER_CONTEXT_MENU = 3
export const OT_MOUSE_POINTER_HELP = 4
export const OT_MOUSE_POINTER_POINTER = 5
export const OT_MOUSE_POINTER_PROGRESS = 6
export const OT_MOUSE_POINTER_WAIT = 7
export const OT_MOUSE_POINTER_CELL = 8
export const OT_MOUSE_POINTER_CROSSHAIR = 9
export const OT_MOUSE_POINTER_TEXT = 10
export const OT_MOUSE_POINTER_VERTICAL_TEXT = 11
export const OT_MOUSE_POINTER_ALIAS = 12
export const OT_MOUSE_POINTER_COPY = 13
export const OT_MOUSE_POINTER_MOVE = 14
export const OT_MOUSE_POINTER_NO_DROP = 15
export const OT_MOUSE_POINTER_NOT_ALLOWED = 16
export const OT_MOUSE_POINTER_GRAB = 17
export const OT_MOUSE_POINTER_GRABBING = 18
export const OT_MOUSE_POINTER_ALL_SCROLL = 19
export const OT_MOUSE_POINTER_COL_RESIZE = 20
export const OT_MOUSE_POINTER_ROW_RESIZE = 21
export const OT_MOUSE_POINTER_N_RESIZE = 22
export const OT_MOUSE_POINTER_E_RESIZE = 23
export const OT_MOUSE_POINTER_S_RESIZE = 24
export const OT_MOUSE_POINTER_W_RESIZE = 25
export const OT_MOUSE_POINTER_NE_RESIZE = 26
export const OT_MOUSE_POINTER_NW_RESIZE = 27
export const OT_MOUSE_POINTER_SE_RESIZE = 28
export const OT_MOUSE_POINTER_SW_RESIZE = 29
export const OT_MOUSE_POINTER_EW_RESIZE = 30
export const OT_MOUSE_POINTER_NS_RESIZE = 31
export const OT_MOUSE_POINTER_NESW_RESIZE = 32
export const OT_MOUSE_POINTER_NWSE_RESIZE = 33
export const OT_MOUSE_POINTER_ZOOM_IN = 34
export const OT_MOUSE_POINTER_ZOOM_OUT = 35
export const OT_MOUSE_POINTER_MAX = 35
export const OT_MOUSE_POINTER_UNCHANGED = 4294967295
export const OT_EDIT_DELETE_FORWARD = 0
export const OT_EDIT_BACKSPACE = 1
export const OT_EDIT_NEW_LINE = 2
export const OT_EDIT_DELETE_LINE = 3
export const OT_EDIT_MOVE_LEFT = 4
export const OT_EDIT_MOVE_RIGHT = 5
export const OT_EDIT_MOVE_UP = 6
export const OT_EDIT_MOVE_DOWN = 7
export const OT_EDIT_GOTO_LINE = 8
export const OT_EDIT_CURSOR_OFFSET = 9
export const OT_EDIT_CLEAR = 10
export const OT_EDIT_CLEAR_HISTORY = 11
export const OT_EDIT_DEBUG_ROPE = 12
export const OT_EDIT_CURSOR_OFFSET_ATOMIC = 13
export const OT_EDIT_KEEP_OUTSIDE = 14
export const OT_EDIT_ATOMIC = 1
export const OT_EDIT_POSITION_CURSOR = 0
export const OT_EDIT_POSITION_NEXT_WORD = 1
export const OT_EDIT_POSITION_PREV_WORD = 2
export const OT_EDIT_POSITION_EOL = 3
export const OT_EDIT_POSITION_OFFSET = 4
export const OT_EDIT_POSITION_COORDS = 5
export const OT_EDIT_POSITION_LINE_START = 6
export const OT_EDIT_POSITION_END = 7
export const OT_EDIT_POSITION_PREV_CHAR = 8
export const OT_EDIT_BYTE_TO_CELL = 0
export const OT_EDIT_CELL_TO_BYTE = 1
export const OT_EDIT_UTF16_TO_CELL = 2
export const OT_EDIT_CELL_TO_UTF16 = 3
export const OT_EDITOR_STYLE_FOREGROUND = 1
export const OT_EDITOR_STYLE_BACKGROUND = 2
export const OT_EDITOR_STYLE_ATTRIBUTES = 4
export const OT_EDITOR_STYLE_ATTRIBUTE_MASK = 8
export const OT_EDIT_HIGHLIGHT_ADD_LINE = 0
export const OT_EDIT_HIGHLIGHT_ADD_RANGE = 1
export const OT_EDIT_HIGHLIGHT_REMOVE_REF = 2
export const OT_EDIT_HIGHLIGHT_CLEAR_LINE = 3
export const OT_EDIT_HIGHLIGHT_CLEAR_ALL = 4
export const OT_STYLE_RUN_FLAG = 2147483648
export const OT_GROUP_SET_NAME_COUNT_MAX = 16
export const OT_GROUP_SET_NAME_BYTE_COUNT_MAX = 64
export const OT_EDIT_MARK_ADD = 0
export const OT_EDIT_MARK_REMOVE = 1
export const OT_EDIT_MARK_CLEAR = 2
export const OT_EDIT_MARK_ATOMIC = 1
export const OT_EDIT_MARK_STYLE_VALUE = 2
export const OT_EDIT_MARK_ANY_KIND = 4294967295
export const OT_MD_CONCEAL = 1
export const OT_MD_HYPERLINKS = 2
export const OT_MD_MATH = 4
export const OT_MD_HOOK = 8
export const OT_MD_HOOK_FILTER_BYTE_COUNT_MAX = 256
export const OT_MD_PARAGRAPH = 0
export const OT_MD_HEADING = 1
export const OT_MD_CODE = 2
export const OT_MD_HTML = 3
export const OT_MD_RULE = 4
export const OT_MD_TABLE = 5
export const OT_MD_TABLE_ROW = 6
export const OT_MD_TABLE_CELL = 7
export const OT_MD_QUOTE = 8
export const OT_MD_LIST = 9
export const OT_MD_ITEM = 10
export const OT_MD_BLOCK_CLOSED = 1
export const OT_MD_BLOCK_SETEXT = 2
export const OT_MD_BLOCK_ORDERED = 4
export const OT_MD_BLOCK_TIGHT = 8
export const OT_MD_BLOCK_TASK = 16
export const OT_MD_BLOCK_CHECKED = 32
export const OT_MD_BLOCK_BLANK_AFTER = 64
export const OT_MD_BLOCK_FENCED = 128
export const OT_MD_BLOCK_HOOKED = 256
export const OT_MD_BLOCK_MATH = 512
export const OT_MD_BLOCK_HEADER = 1024
export const OT_MD_BLOCK_OPEN = 2048
export const OT_MD_BLOCK_ALIGN_LEFT = 4096
export const OT_MD_BLOCK_ALIGN_RIGHT = 8192
export const OT_MD_SPAN_CODE = 1
export const OT_MD_SPAN_MATH = 2
export const OT_EDITOR_MOVE_UP = 0
export const OT_EDITOR_MOVE_DOWN = 1
export const OT_EDITOR_GOTO_LINE_END = 2
export const OT_EDITOR_DELETE_SELECTION = 3
export const OT_EDITOR_CURSOR_OFFSET = 4
export const OT_EDITOR_WRAP_MODE = 5
export const OT_EDITOR_TAB_INDICATOR = 6
export const OT_EDITOR_SELECT_SET = 0
export const OT_EDITOR_SELECT_UPDATE = 1
export const OT_EDITOR_SELECT_RESET = 2
export const OT_EDITOR_SELECT_LOCAL = 3
export const OT_EDITOR_SELECT_LOCAL_UPDATE = 4
export const OT_EDITOR_SELECT_LOCAL_RESET = 5
export const OT_EDITOR_SELECT_CELL = 6
export const OT_EDITOR_SELECT_OCCUPANCY = 7
export const OT_EDITOR_SELECT_INCLUSIVE = 8
export const OT_EDITOR_SELECT_COLORS = 9
export const OT_SELECT_DOCUMENT_SET = 0
export const OT_SELECT_DOCUMENT_UPDATE = 1
export const OT_SELECT_DOCUMENT_RESET = 2
export const OT_SELECT_VIEWPORT_SET = 3
export const OT_SELECT_VIEWPORT_UPDATE = 4
export const OT_SELECT_VIEWPORT_RESET = 5
export const OT_SELECTION_CELL = 0
export const OT_SELECTION_WORD = 1
export const OT_SELECTION_LINE = 2
export const OT_SELECTION_OCCUPANCY_CELL = 0
export const OT_SELECTION_OCCUPANCY_BOUNDARY = 1
export const OT_EDITOR_POSITION_CURSOR = 0
export const OT_EDITOR_POSITION_NEXT_WORD = 1
export const OT_EDITOR_POSITION_PREV_WORD = 2
export const OT_EDITOR_POSITION_EOL = 3
export const OT_EDITOR_POSITION_VISUAL_SOL = 4
export const OT_EDITOR_POSITION_VISUAL_EOL = 5
export const OT_IMAGE_FIT = 0
export const OT_IMAGE_COVER = 1
export const OT_IMAGE_FILL = 2
export const OT_IMAGE_PROTOCOL_AUTO = 0
export const OT_IMAGE_PROTOCOL_KITTY = 1
export const OT_IMAGE_PROTOCOL_SIXEL = 2
export const OT_IMAGE_PROTOCOL_BLOCKS = 3
export const OT_IMAGE_DRAW_SOURCE_WIDTH = 1
export const OT_IMAGE_DRAW_SOURCE_HEIGHT = 2
export const OT_IMAGE_ENCODED_BYTES_MAX = 67108864
export const OT_IMAGE_FORMAT_UNKNOWN = 0
export const OT_IMAGE_FORMAT_PNG = 1
export const OT_IMAGE_FORMAT_RGBA = 2
export const OT_IMAGE_FORMAT_JPEG = 3
export const OT_IMAGE_FORMAT_WEBP = 4
export const OT_IMAGE_FORMAT_GIF = 5
export const OT_IMAGE_ASSUMED_SRGB = 0
export const OT_IMAGE_EXPLICIT_SRGB = 1
export const OT_IMAGE_RGBA8 = 0
export const OT_IMAGE_BGRA8 = 1
export const OT_IMAGE_ALPHA_STRAIGHT = 0
export const OT_IMAGE_ALPHA_OPAQUE = 1
export const OT_IMAGE_FILTER_DEFAULT = 0
export const OT_IMAGE_FILTER_AREA = 1
export const OT_IMAGE_FILTER_TRIANGLE = 2
export const OT_IMAGE_FILTER_CUBIC_BSPLINE = 3
export const OT_IMAGE_FILTER_CATMULL_ROM = 4
export const OT_IMAGE_FILTER_MITCHELL = 5
export const OT_IMAGE_FILTER_NEAREST = 6
export const OT_IMAGE_ROTATE_90 = 0
export const OT_IMAGE_ROTATE_180 = 1
export const OT_IMAGE_ROTATE_270 = 2
export const OT_IMAGE_FLIP = 3
export const OT_IMAGE_FLOP = 4
export const OT_IMAGE_BLEND_SOURCE_OVER = 0
export const OT_IMAGE_BLEND_SOURCE = 1
export const OT_IMAGE_BLEND_DESTINATION_OVER = 2
export const OT_VIDEO_OPEN_NO_AUDIO = 1
export const OT_VIDEO_PLAYING = 1
export const OT_VIDEO_ENDED = 2
export const OT_VIDEO_BUFFERING = 4
export const OT_VIDEO_AUDIO = 8
export const OT_VIDEO_HAS_FRAME = 16
export const OT_VIDEO_ERROR = 32
export const OT_VIDEO_DECODER_ABI_VERSION = 1
export const OT_AUDIO_START_NO_DEVICE = 1
export const OT_TEXT_VIEW_WRAP_WIDTH = 0
export const OT_TEXT_VIEW_WRAP_MODE = 1
export const OT_TEXT_VIEW_FIRST_LINE_OFFSET = 2
export const OT_TEXT_VIEW_TAB_INDICATOR = 3
export const OT_TEXT_VIEW_TRUNCATE = 4
export const OT_TEXT_VIEW_TEXT_ALIGN = 5
export const OT_TEXT_REPLACEMENT_COUNT_MAX = 256
export const OT_TEXT_REPLACEMENT_CHUNKS_MAX = 4096
export const OT_TEXT_REPLACEMENT_BYTES_MAX = 4194304
export const OT_TEXT_REPLACEMENT_URL_BYTES_MAX = 1048576
export const OT_BUFFER_TEXT_BYTES_MAX = 65536
export const OT_BUFFER_DRAW_CLEAR = 0
export const OT_BUFFER_DRAW_FILL = 1
export const OT_BUFFER_DRAW_TEXT = 2
export const OT_BUFFER_DRAW_CELL = 3
export const OT_BUFFER_DRAW_CELL_BLEND = 4
export const OT_BUFFER_DRAW_CHAR = 5
export const OT_BUFFER_DRAW_BOX = 6
export const OT_BUFFER_DRAW_COMPOSE = 7
export const OT_BUFFER_DRAW_RESPECT_ALPHA = 8
export const OT_BUFFER_DRAW_HAS_BACKGROUND = 1
export const OT_BUFFER_DRAW_HAS_SOURCE_WIDTH = 2
export const OT_BUFFER_DRAW_HAS_SOURCE_HEIGHT = 4
export const OT_BUFFER_DRAW_FIT_ELLIPSIS = 16
export const OT_BUFFER_STACK_DEPTH_MAX = 256
export const OT_BUFFER_STACK_GET_OPACITY = 0
export const OT_BUFFER_STACK_PUSH_SCISSOR = 1
export const OT_BUFFER_STACK_POP_SCISSOR = 2
export const OT_BUFFER_STACK_CLEAR_SCISSORS = 3
export const OT_BUFFER_STACK_PUSH_OPACITY = 4
export const OT_BUFFER_STACK_POP_OPACITY = 5
export const OT_BUFFER_STACK_CLEAR_OPACITY = 6
export const OT_BUFFER_GRID_INNER = 1
export const OT_BUFFER_GRID_OUTER = 2
export const OT_CELL_CHAR_KIND_MASK = 3221225472
export const OT_CELL_CHAR_IMAGE = 1073741824
export const OT_CELL_CHAR_GRAPHEME = 2147483648
export const OT_CELL_CHAR_CONTINUATION = 3221225472
export const OT_SESSION_CONTROL_PACKET_BYTES = 4096
export const OT_TERMINAL_ALTERNATE_SCREEN = 1
export const OT_TERMINAL_MOUSE = 2
export const OT_TERMINAL_MOUSE_MOVEMENT = 4
export const OT_TERMINAL_CLEAR_ON_CLOSE = 8
export const OT_TERMINAL_REPLY_SENTINEL = 16
export const OT_TERMINAL_SYNC_ALWAYS = 32
export const OT_TERMINAL_SYNC_NEVER = 64
export const OT_TERMINAL_HOST_MULTIPLEXER = 128
export const OT_KITTY_KEYBOARD_DISAMBIGUATE = 1
export const OT_KITTY_KEYBOARD_EVENT_TYPES = 2
export const OT_KITTY_KEYBOARD_ALTERNATE_KEYS = 4
export const OT_KITTY_KEYBOARD_ALL_KEYS_AS_ESCAPES = 8
export const OT_KITTY_KEYBOARD_REPORT_TEXT = 16
export const OT_KITTY_KEYBOARD_ALL = 31
export const OT_CONTROL_CAPABILITY_RESPONSE = 1
export const OT_CONTROL_TITLE = 2
export const OT_CONTROL_MOUSE = 3
export const OT_CONTROL_KITTY_KEYBOARD_FLAGS = 4
export const OT_CONTROL_RESTORE_MODES = 5
export const OT_CONTROL_QUERY_PIXEL_RESOLUTION = 6
export const OT_CONTROL_QUERY_THEME_COLORS = 7
export const OT_CONTROL_CURSOR = 8
export const OT_CONTROL_RESET_BACKGROUND = 9
export const OT_CONTROL_PALETTE_QUERY = 10
export const OT_CONTROL_PROGRAM_STATUS = 11
export const OT_CONTROL_END_REPLY_SENTINEL = 12
export const OT_CONTROL_PROGRAM_RESUME = 13
export const OT_CURSOR_POSITION = 1
export const OT_CURSOR_STYLE = 2
export const OT_CURSOR_BLINKING = 4
export const OT_CURSOR_COLOR = 8
export const OT_CURSOR_MOUSE_POINTER = 16
export const OT_PROGRAM_STATE_IDLE = 1
export const OT_PROGRAM_STATE_WORKING = 2
export const OT_PROGRAM_STATE_DONE = 3
export const OT_PROGRAM_STATE_BLOCKED = 4
export const OT_PROGRAM_STATE_ERROR = 5
export const OT_PROGRAM_STATE_CLEAR = 6
export const OT_PROGRAM_KIND_PERMISSION = 1
export const OT_PROGRAM_KIND_QUESTION = 2
export const OT_PROGRAM_KIND_AUTH = 3
export const OT_PROGRAM_STATUS_PROGRESS = 1
export const OT_PROGRAM_RESUME_CLEAR = 1
export const OT_CAP_KITTY_KEYBOARD = 1
export const OT_CAP_KITTY_GRAPHICS = 2
export const OT_CAP_RGB = 4
export const OT_CAP_ANSI256 = 8
export const OT_CAP_SGR_PIXELS = 16
export const OT_CAP_COLOR_SCHEME_UPDATES = 32
export const OT_CAP_EXPLICIT_WIDTH = 64
export const OT_CAP_SCALED_TEXT = 128
export const OT_CAP_SIXEL = 256
export const OT_CAP_FOCUS_TRACKING = 512
export const OT_CAP_SYNC = 1024
export const OT_CAP_BRACKETED_PASTE = 2048
export const OT_CAP_HYPERLINKS = 4096
export const OT_CAP_OSC52 = 8192
export const OT_CAP_NOTIFICATIONS = 16384
export const OT_CAP_EXPLICIT_CURSOR_POSITIONING = 32768
export const OT_CAP_REMOTE = 65536
export const OT_CAP_PROGRAM_STATUS = 131072
export const OT_TERMINAL_UNINITIALIZED = 0
export const OT_TERMINAL_SETTING_UP = 1
export const OT_TERMINAL_ACTIVE = 2
export const OT_TERMINAL_SUSPENDING = 3
export const OT_TERMINAL_SUSPENDED = 4
export const OT_TERMINAL_RESUMING = 5
export const OT_TERMINAL_CLOSING = 6
export const OT_TERMINAL_RESTORED = 7
export const OT_TERMINAL_FAILED = 8
export const OT_TERMINAL_CANCELLED = 9
export const OT_PUMP_IDLE = 0
export const OT_PUMP_AGAIN = 1
export const OT_PUMP_OUTPUT_PENDING = 2
export const OT_PUMP_WAIT_UNTIL = 3
export const OT_PUMP_CLOSED = 4
export const OT_STDOUT_IDLE = 0
export const OT_STDOUT_IN_FLIGHT = 1
export const OT_INPUT_KEY = 1
export const OT_INPUT_MOUSE = 2
export const OT_INPUT_PASTE = 3
export const OT_INPUT_FOCUS = 4
export const OT_INPUT_REPLY = 5
export const OT_INPUT_KEY_PRESS = 1
export const OT_INPUT_KEY_REPEAT = 2
export const OT_INPUT_KEY_RELEASE = 3
export const OT_INPUT_MOUSE_DOWN = 1
export const OT_INPUT_MOUSE_UP = 2
export const OT_INPUT_MOUSE_MOVE = 3
export const OT_INPUT_MOUSE_DRAG = 4
export const OT_INPUT_MOUSE_SCROLL = 5
export const OT_INPUT_MOUSE_BUTTON_NONE = 255
export const OT_INPUT_FOCUS_OUT = 0
export const OT_INPUT_FOCUS_IN = 1
export const OT_INPUT_MOD_SHIFT = 1
export const OT_INPUT_MOD_ALT = 2
export const OT_INPUT_MOD_CTRL = 4
export const OT_INPUT_MOD_SUPER = 8
export const OT_INPUT_MOD_HYPER = 16
export const OT_INPUT_MOD_META = 32
export const OT_INPUT_MOD_CAPS_LOCK = 64
export const OT_INPUT_MOD_NUM_LOCK = 128
export const OT_INPUT_KEY_KITTY = 1
export const OT_INPUT_KEY_TEXT_TRUNCATED = 2
export const OT_INPUT_KEY_TYPED = 4
export const OT_INPUT_PASTE_START = 1
export const OT_INPUT_PASTE_END = 2
export const OT_INPUT_REPLY_FRAGMENT = 1
export const OT_INPUT_REPLY_CURSOR_POSITION = 2
export const OT_INPUT_REPLY_CSI = 1
export const OT_INPUT_REPLY_SS3 = 2
export const OT_INPUT_REPLY_OSC = 3
export const OT_INPUT_REPLY_DCS = 4
export const OT_INPUT_REPLY_APC = 5
export const OT_INPUT_KEY_ESCAPE = 27
export const OT_INPUT_KEY_ENTER = 13
export const OT_INPUT_KEY_TAB = 9
export const OT_INPUT_KEY_BACKSPACE = 127
export const OT_INPUT_KEY_INSERT = 57348
export const OT_INPUT_KEY_DELETE = 57349
export const OT_INPUT_KEY_LEFT = 57350
export const OT_INPUT_KEY_RIGHT = 57351
export const OT_INPUT_KEY_UP = 57352
export const OT_INPUT_KEY_DOWN = 57353
export const OT_INPUT_KEY_PAGE_UP = 57354
export const OT_INPUT_KEY_PAGE_DOWN = 57355
export const OT_INPUT_KEY_HOME = 57356
export const OT_INPUT_KEY_END = 57357
export const OT_INPUT_KEY_CAPS_LOCK = 57358
export const OT_INPUT_KEY_SCROLL_LOCK = 57359
export const OT_INPUT_KEY_NUM_LOCK = 57360
export const OT_INPUT_KEY_PRINT_SCREEN = 57361
export const OT_INPUT_KEY_PAUSE = 57362
export const OT_INPUT_KEY_MENU = 57363
export const OT_INPUT_KEY_F1 = 57364
export const OT_INPUT_KEY_F35 = 57398
export const OT_INPUT_KEY_KP_0 = 57399
export const OT_INPUT_KEY_KP_9 = 57408
export const OT_INPUT_KEY_KP_DECIMAL = 57409
export const OT_INPUT_KEY_KP_DIVIDE = 57410
export const OT_INPUT_KEY_KP_MULTIPLY = 57411
export const OT_INPUT_KEY_KP_SUBTRACT = 57412
export const OT_INPUT_KEY_KP_ADD = 57413
export const OT_INPUT_KEY_KP_ENTER = 57414
export const OT_INPUT_KEY_KP_EQUAL = 57415
export const OT_INPUT_KEY_KP_SEPARATOR = 57416
export const OT_INPUT_KEY_KP_LEFT = 57417
export const OT_INPUT_KEY_KP_RIGHT = 57418
export const OT_INPUT_KEY_KP_UP = 57419
export const OT_INPUT_KEY_KP_DOWN = 57420
export const OT_INPUT_KEY_KP_PAGE_UP = 57421
export const OT_INPUT_KEY_KP_PAGE_DOWN = 57422
export const OT_INPUT_KEY_KP_HOME = 57423
export const OT_INPUT_KEY_KP_END = 57424
export const OT_INPUT_KEY_KP_INSERT = 57425
export const OT_INPUT_KEY_KP_DELETE = 57426
export const OT_INPUT_KEY_KP_BEGIN = 57427
export const OT_INPUT_KEY_MEDIA_PLAY = 57428
export const OT_INPUT_KEY_MEDIA_PAUSE = 57429
export const OT_INPUT_KEY_MEDIA_PLAY_PAUSE = 57430
export const OT_INPUT_KEY_MEDIA_REVERSE = 57431
export const OT_INPUT_KEY_MEDIA_STOP = 57432
export const OT_INPUT_KEY_MEDIA_FAST_FORWARD = 57433
export const OT_INPUT_KEY_MEDIA_REWIND = 57434
export const OT_INPUT_KEY_MEDIA_TRACK_NEXT = 57435
export const OT_INPUT_KEY_MEDIA_TRACK_PREVIOUS = 57436
export const OT_INPUT_KEY_MEDIA_RECORD = 57437
export const OT_INPUT_KEY_LOWER_VOLUME = 57438
export const OT_INPUT_KEY_RAISE_VOLUME = 57439
export const OT_INPUT_KEY_MUTE_VOLUME = 57440
export const OT_INPUT_KEY_LEFT_SHIFT = 57441
export const OT_INPUT_KEY_LEFT_CONTROL = 57442
export const OT_INPUT_KEY_LEFT_ALT = 57443
export const OT_INPUT_KEY_LEFT_SUPER = 57444
export const OT_INPUT_KEY_LEFT_HYPER = 57445
export const OT_INPUT_KEY_LEFT_META = 57446
export const OT_INPUT_KEY_RIGHT_SHIFT = 57447
export const OT_INPUT_KEY_RIGHT_CONTROL = 57448
export const OT_INPUT_KEY_RIGHT_ALT = 57449
export const OT_INPUT_KEY_RIGHT_SUPER = 57450
export const OT_INPUT_KEY_RIGHT_HYPER = 57451
export const OT_INPUT_KEY_RIGHT_META = 57452
export const OT_INPUT_KEY_ISO_LEVEL3_SHIFT = 57453
export const OT_INPUT_KEY_ISO_LEVEL5_SHIFT = 57454
export const OT_INPUT_EXPECT_REPLIES = 1
export const OT_INPUT_EXPECT_KITTY_KEYBOARD = 2
export const OT_INPUT_EXPECT_CURSOR_POSITION = 4
export const OT_INPUT_EXPECT_SENTINEL = 8
export const OT_INPUT_EXPECT_ESCAPE_PREFIX = 16
export const OT_INPUT_EVENTS_MIN = 4
export const OT_INPUT_PAYLOAD_BYTES_MIN = 4384
export const OT_INPUT_TIMEOUT_NS = 20000000
export const OT_DIAGNOSTIC_MESSAGE_BYTES = 4096
export const OT_DIAGNOSTIC_TRUNCATED = 1
export const OT_DIAGNOSTIC_QUEUE_MAX = 64
export const OT_SCENE_RECORD_BYTES_MAX = 67108864
export const OT_SCENE_RECORD_PHASE_BEFORE = 0
export const OT_SCENE_RECORD_PHASE_SELF = 1
export const OT_SCENE_RECORD_PHASE_AFTER = 2
export const OT_SCENE_RECORD_SLOT = 0
export const OT_SCENE_RECORD_DRAW = 1
export const OT_SCENE_RECORD_STACK = 2
export const OT_SCENE_RECORD_GRID = 3
export const OT_SCENE_RECORD_PACKED = 4
export const OT_SCENE_RECORD_SUPERSAMPLE = 5
export const OT_SCENE_RECORD_GRAYSCALE = 6
export const OT_SCENE_RECORD_COLOR_MATRIX = 7
export const OT_SCENE_RECORD_TEXT_VIEW = 8
export const OT_SCENE_RECORD_EDITOR_VIEW = 9
export const OT_SCENE_RECORD_SCENE_BODY = 10
export const OT_SCENE_RECORD_IMAGE = 11
export const OT_SCENE_RECORD_UNICODE = 12
export const OT_SCENE_RECORD_CELLS = 13
export const OT_SCENE_RECORD_GRAYSCALE_FOREGROUND = 1
export const OT_SCENE_RECORD_GRAYSCALE_BACKGROUND = 2
export const OT_SCENE_RECORD_GRAYSCALE_SUPERSAMPLED = 4
export const OT_INPUT_RESET_KEEP_REPLY = 1
export const OT_CLIPBOARD_OPERATION_PENDING = 0
export const OT_CLIPBOARD_OPERATION_READ = 1
export const OT_CLIPBOARD_OPERATION_EMPTY = 2
export const OT_CLIPBOARD_OPERATION_WRITTEN = 3
export const OT_CLIPBOARD_OPERATION_CLEARED = 4
export const OT_CLIPBOARD_OPERATION_UNSUPPORTED = 5
export const OT_CLIPBOARD_OPERATION_CANCELLED = 6
export const OT_CLIPBOARD_OPERATION_TIMED_OUT = 7
export const OT_CLIPBOARD_OPERATION_LIMIT_EXCEEDED = 8
export const OT_CLIPBOARD_OPERATION_FAILED = 9
export const OT_CLIPBOARD_OPERATION_INVALID_HANDLE = 10
export const OT_CLIPBOARD_START_OK = 0
export const OT_CLIPBOARD_START_INVALID_SERVICE = 1
export const OT_CLIPBOARD_START_SHUTTING_DOWN = 2
export const OT_CLIPBOARD_START_LIMIT_EXCEEDED = 3
export const OT_CLIPBOARD_START_INVALID_ARGUMENT = 4
export const OT_CLIPBOARD_START_OUT_OF_MEMORY = 5
export const OT_CLIPBOARD_CANCEL_REQUESTED = 0
export const OT_CLIPBOARD_CANCEL_ALREADY_TERMINAL = 1
export const OT_CLIPBOARD_CANCEL_INVALID_HANDLE = 2
export const OT_CLIPBOARD_COPY_OK = 0
export const OT_CLIPBOARD_COPY_BUFFER_TOO_SMALL = 1
export const OT_CLIPBOARD_COPY_INVALID_HANDLE = 2
export const OT_CLIPBOARD_COPY_INVALID_STATE = 3
export const OT_CLIPBOARD_COPY_INVALID_ARGUMENT = 4
export const OT_CLIPBOARD_DESTROY_DESTROYED = 0
export const OT_CLIPBOARD_DESTROY_NOT_READY = 1
export const OT_CLIPBOARD_DESTROY_INVALID_HANDLE = 2
export const OT_CLIPBOARD_SHUTDOWN_PENDING = 0
export const OT_CLIPBOARD_SHUTDOWN_READY = 1
export const OT_CLIPBOARD_SHUTDOWN_INVALID_HANDLE = 2

export const nativeSymbols = {
  ot_scene_set_hooks: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_frame_step_with_geometry: {
    args: ["ptr", "buffer", "ptr", "buffer", "ptr", "u32", "buffer", "buffer"],
    returns: "i32",
  },
  ot_scene_frame_get_paint_slots: { args: ["ptr", "buffer", "buffer", "buffer", "u32", "buffer"], returns: "i32" },
  ot_scene_frame_cancel: { args: ["ptr", "buffer", "u64"], returns: "i32" },
  ot_scene_create_node: { args: ["ptr", "buffer", "u32", "u32", "buffer"], returns: "i32" },
  ot_scene_destroy_node: { args: ["ptr", "buffer"], returns: "i32" },
  ot_scene_move_node: { args: ["ptr", "buffer", "ptr", "u32"], returns: "i32" },
  ot_scene_clear_children: { args: ["ptr", "buffer"], returns: "i32" },
  ot_scene_set_measure: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_scene_has_measure: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_reaches_hooks: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_painted: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_mark_dirty: { args: ["ptr", "buffer"], returns: "i32" },
  ot_scene_set_style: { args: ["ptr", "buffer", "u32", "u32", "u32", "u32", "f32", "u32"], returns: "i32" },
  ot_scene_get_style: { args: ["ptr", "buffer", "u32", "u32", "u32", "buffer"], returns: "i32" },
  ot_scene_set_paint: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_flush: { args: ["ptr", "ptr", "u32", "buffer"], returns: "i32" },
  ot_scene_set_surface: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_scene_set_box_details: { args: ["ptr", "buffer", "buffer", "ptr", "u32", "ptr", "u32"], returns: "i32" },
  ot_scene_set_box_sides: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_set_viewport: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_scene_set_scroll: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_set_scroll_arrow: { args: ["ptr", "buffer", "u32", "u32", "buffer", "ptr", "u32"], returns: "i32" },
  ot_scene_scroll_to: { args: ["ptr", "buffer", "f64", "f64", "u32", "ptr"], returns: "i32" },
  ot_scene_scroll_request: { args: ["ptr", "buffer", "u32", "ptr", "u32", "u32", "ptr"], returns: "i32" },
  ot_scene_get_scroll: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_set_focus: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_scene_set_slider: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_set_arrow: { args: ["ptr", "buffer", "buffer", "ptr", "u32"], returns: "i32" },
  ot_scene_get_slider_thumb: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_set_text: { args: ["ptr", "buffer", "ptr", "u32"], returns: "i32" },
  ot_scene_set_styled_text: { args: ["ptr", "buffer", "ptr", "u32", "ptr", "u32", "ptr", "u32"], returns: "i32" },
  ot_scene_set_text_options: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_set_text_selection: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_scene_get_text_selection: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_get_selected_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_scene_get_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_scene_get_text_info: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_get_text_lines: { args: ["ptr", "buffer", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_scene_get_text_byte_at: { args: ["ptr", "buffer", "i32", "i32", "buffer"], returns: "i32" },
  ot_scene_get_layout: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_scene_paint: { args: ["ptr", "buffer", "buffer", "u32", "u32", "buffer"], returns: "i32" },
  ot_scene_hit_test: { args: ["ptr", "buffer", "i32", "i32", "buffer"], returns: "i32" },
  ot_scene_hit_test_excluding: { args: ["ptr", "buffer", "i32", "i32", "u32", "buffer"], returns: "i32" },
  ot_scene_get_stats: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_set_debug_flags: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_scene_get_cursor_state: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_scene_frame_copy_buffer: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_scene_measure_layout: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_render_split: { args: ["ptr", "buffer", "ptr", "ptr", "u32", "u32", "u32", "buffer"], returns: "i32" },
  ot_session_split_control: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_session_set_screen: { args: ["ptr", "buffer", "u32", "u32", "u32", "buffer", "u32"], returns: "i32" },
  ot_session_sync_detached: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_unicode_create: { args: ["ptr", "ptr", "u32", "u32", "buffer"], returns: "i32" },
  ot_unicode_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_unicode_get: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_buffer_draw_unicode: {
    args: ["ptr", "buffer", "ptr", "buffer", "u32", "i32", "i32", "buffer", "buffer", "u32"],
    returns: "i32",
  },
  ot_embedded_terminal_create: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_embedded_terminal_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_embedded_terminal_write: { args: ["ptr", "buffer", "ptr", "u32"], returns: "i32" },
  ot_embedded_terminal_resize: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_embedded_terminal_set_default_colors: { args: ["ptr", "buffer", "ptr", "u32", "u32", "u32"], returns: "i32" },
  ot_embedded_terminal_command: { args: ["ptr", "buffer", "u32", "i32"], returns: "i32" },
  ot_embedded_terminal_set_selection: { args: ["ptr", "buffer", "u32", "i32", "u32", "i32"], returns: "i32" },
  ot_embedded_terminal_get_selected_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_embedded_terminal_compose: { args: ["ptr", "buffer", "buffer", "ptr", "i32", "i32"], returns: "i32" },
  ot_embedded_terminal_cursor_get: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_embedded_terminal_scrollbar_get: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_embedded_terminal_encode_key: {
    args: ["ptr", "buffer", "buffer", "ptr", "u32", "ptr", "u32", "ptr", "u32", "buffer"],
    returns: "i32",
  },
  ot_embedded_terminal_encode_mouse: { args: ["ptr", "buffer", "buffer", "buffer", "u32", "buffer"], returns: "i32" },
  ot_embedded_terminal_encode_paste: { args: ["ptr", "buffer", "ptr", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_embedded_terminal_encode_focus: { args: ["ptr", "buffer", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_embedded_terminal_drain_responses: { args: ["ptr", "buffer", "buffer", "u32", "buffer"], returns: "i32" },
  ot_edit_buffer_create: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_edit_buffer_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_editor_view_create: { args: ["ptr", "buffer", "u32", "u32", "buffer"], returns: "i32" },
  ot_editor_view_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_syntax_style_create: { args: ["ptr", "buffer"], returns: "i32" },
  ot_syntax_style_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_edit_buffer_set_syntax_style: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_edit_buffer_set_text: { args: ["ptr", "buffer", "ptr", "u32", "u32"], returns: "i32" },
  ot_edit_buffer_insert_text: { args: ["ptr", "buffer", "ptr", "u32"], returns: "i32" },
  ot_edit_buffer_delete_range: { args: ["ptr", "buffer", "u32", "u32", "u32", "u32"], returns: "i32" },
  ot_edit_buffer_set_cursor: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_edit_buffer_get_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_edit_buffer_get_info: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_edit_buffer_set_tab_width: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_edit_buffer_command: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_edit_buffer_history: { args: ["ptr", "buffer", "u32", "buffer", "u32", "buffer"], returns: "i32" },
  ot_edit_buffer_get_position: { args: ["ptr", "buffer", "u32", "u32", "u32", "buffer"], returns: "i32" },
  ot_edit_buffer_get_range: {
    args: ["ptr", "buffer", "u32", "u32", "u32", "u32", "u32", "ptr", "u32", "buffer"],
    returns: "i32",
  },
  ot_edit_buffer_convert_offset: { args: ["ptr", "buffer", "u32", "u32", "buffer"], returns: "i32" },
  ot_edit_buffer_measure_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_edit_measure_text: { args: ["ptr", "ptr", "u32", "u32", "u32", "buffer"], returns: "i32" },
  ot_edit_buffer_set_defaults: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_syntax_style_register: { args: ["ptr", "buffer", "ptr", "u32", "buffer", "buffer"], returns: "i32" },
  ot_syntax_style_resolve: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_syntax_style_get_count: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_edit_buffer_highlight: { args: ["ptr", "buffer", "u32", "u32", "ptr"], returns: "i32" },
  ot_edit_buffer_get_highlights: { args: ["ptr", "buffer", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_context_group_set: { args: ["ptr", "buffer", "u32", "buffer", "u32", "buffer"], returns: "i32" },
  ot_edit_buffer_set_layer: { args: ["ptr", "buffer", "u32", "u32", "u32", "ptr", "u32"], returns: "i32" },
  ot_edit_buffer_mark: { args: ["ptr", "buffer", "u32", "ptr", "ptr"], returns: "i32" },
  ot_edit_buffer_get_marks: { args: ["ptr", "buffer", "u32", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_markdown_create: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_markdown_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_markdown_set_options: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_markdown_append: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_markdown_set: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_markdown_finish: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_markdown_get_source: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_markdown_read_changes: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_markdown_read_source: { args: ["ptr", "buffer", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_markdown_read_leaf: {
    args: ["ptr", "buffer", "u32", "ptr", "u32", "buffer", "ptr", "ptr", "u32", "buffer", "ptr", "u32", "buffer"],
    returns: "i32",
  },
  ot_markdown_bind: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_editor_view_set_viewport: { args: ["ptr", "buffer", "buffer", "u32", "u32"], returns: "i32" },
  ot_editor_view_get_viewport: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_editor_view_set_scroll_margin: { args: ["ptr", "buffer", "f32"], returns: "i32" },
  ot_editor_view_command: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_editor_view_replace_selection: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_editor_view_set_tab_color: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_editor_view_select: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_editor_view_get_info: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_editor_view_get_selection: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_editor_view_get_selected_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_editor_view_get_position: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_editor_view_get_lines: { args: ["ptr", "buffer", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_editor_view_measure: { args: ["ptr", "buffer", "u32", "u32", "buffer"], returns: "i32" },
  ot_editor_view_set_placeholder: { args: ["ptr", "buffer", "ptr", "u32", "ptr", "u32"], returns: "i32" },
  ot_context_set_edit_event_callback: { args: ["ptr", "ptr"], returns: "i32" },
  ot_context_set_selection_colors: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
  ot_scene_set_editor_view: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_scene_set_editor_options: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_image_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_image_inspect: { args: ["ptr", "buffer", "u64", "buffer"], returns: "i32" },
  ot_image_decode: { args: ["ptr", "buffer", "u64", "buffer"], returns: "i32" },
  ot_image_create_pixels: {
    args: ["ptr", "buffer", "u64", "u32", "u32", "u32", "u32", "u32", "buffer"],
    returns: "i32",
  },
  ot_image_update_pixels: { args: ["ptr", "buffer", "buffer", "u64", "u32", "u32", "u32"], returns: "i32" },
  ot_image_clone: { args: ["ptr", "ptr", "buffer", "buffer"], returns: "i32" },
  ot_image_retain: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_image_get_info: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_image_resize: { args: ["ptr", "buffer", "u32", "u32", "u32", "buffer"], returns: "i32" },
  ot_image_extract: { args: ["ptr", "buffer", "u32", "u32", "u32", "u32", "buffer"], returns: "i32" },
  ot_image_extend: { args: ["ptr", "buffer", "u32", "u32", "u32", "u32", "buffer", "buffer"], returns: "i32" },
  ot_image_transform: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_image_composite: { args: ["ptr", "buffer", "buffer", "i32", "i32", "u32", "u8", "buffer"], returns: "i32" },
  ot_image_copy_pixels: { args: ["ptr", "buffer", "buffer", "u64", "u32", "u32"], returns: "i32" },
  ot_image_copy_png: { args: ["ptr", "buffer", "buffer", "u64", "buffer"], returns: "i32" },
  ot_image_take_pixels: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_image_pixels_release: { args: ["ptr", "buffer"], returns: "i32" },
  ot_scene_set_image: { args: ["ptr", "buffer", "ptr", "u32", "u32", "ptr"], returns: "i32" },
  ot_scene_set_crop: { args: ["ptr", "buffer", "u32", "u32", "u32", "u32"], returns: "i32" },
  ot_scene_set_video: { args: ["ptr", "buffer", "u32", "ptr"], returns: "i32" },
  ot_video_open: { args: ["ptr", "buffer", "ptr", "u32", "u32", "buffer"], returns: "i32" },
  ot_video_play: { args: ["ptr", "buffer"], returns: "i32" },
  ot_video_pause: { args: ["ptr", "buffer"], returns: "i32" },
  ot_video_seek: { args: ["ptr", "buffer", "i64"], returns: "i32" },
  ot_video_set_loop: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_video_set_muted: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_video_set_volume: { args: ["ptr", "buffer", "f32"], returns: "i32" },
  ot_video_set_av_sync_offset: { args: ["ptr", "buffer", "i64"], returns: "i32" },
  ot_video_set_max_fps: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_video_get_state: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_video_get_error: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_video_register_decoder: { args: ["ptr"], returns: "i32" },
  ot_video_load_decoder: { args: ["ptr", "u32"], returns: "i32" },
  ot_audio_create: { args: ["ptr", "buffer"], returns: "i32" },
  ot_audio_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_audio_start: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_audio_stop: { args: ["ptr", "buffer"], returns: "i32" },
  ot_audio_load: { args: ["ptr", "buffer", "buffer", "u64", "buffer"], returns: "i32" },
  ot_audio_play: { args: ["ptr", "buffer", "u32", "f32", "buffer"], returns: "i32" },
  ot_audio_stop_voice: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_audio_set_volume: { args: ["ptr", "buffer", "f32"], returns: "i32" },
  ot_audio_mix: { args: ["ptr", "buffer", "buffer", "u32", "u32"], returns: "i32" },
  ot_buffer_draw_image: { args: ["ptr", "buffer", "ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_session_set_image_resolution: { args: ["ptr", "buffer", "u32", "u32", "u32", "u32"], returns: "i32" },
  ot_session_set_kitty_image_transport: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_session_get_kitty_image_transport: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_poll_kitty_image_transport: { args: ["ptr", "buffer", "u64", "buffer"], returns: "i32" },
  ot_session_cancel_kitty_image_transport: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_session_process_kitty_image_reply: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_session_start_kitty_file_probe: { args: ["ptr", "buffer"], returns: "i32" },
  ot_text_buffer_create: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_text_buffer_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_text_buffer_view_create: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_text_buffer_view_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_text_buffer_set_text: { args: ["ptr", "buffer", "ptr", "u32"], returns: "i32" },
  ot_text_buffer_append: { args: ["ptr", "buffer", "ptr", "u32"], returns: "i32" },
  ot_text_buffer_clear: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_text_buffer_set_styled_text: { args: ["ptr", "buffer", "ptr", "u32", "ptr", "u32", "ptr", "u32"], returns: "i32" },
  ot_text_buffer_replace_styled_batch: {
    args: ["ptr", "buffer", "u32", "buffer", "u32", "buffer", "u32", "buffer", "u32", "buffer"],
    returns: "i32",
  },
  ot_text_buffer_set_syntax_style: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_text_buffer_get_info: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_text_buffer_get_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_text_buffer_get_range: { args: ["ptr", "buffer", "u32", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_text_buffer_set_defaults: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_text_buffer_set_tab_width: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_text_buffer_set_width_method: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_text_buffer_highlight: { args: ["ptr", "buffer", "u32", "u32", "ptr"], returns: "i32" },
  ot_text_buffer_get_highlights: { args: ["ptr", "buffer", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_text_buffer_set_layer: { args: ["ptr", "buffer", "u32", "u32", "u32", "ptr", "u32"], returns: "i32" },
  ot_text_buffer_view_set_viewport: { args: ["ptr", "buffer", "buffer", "u32"], returns: "i32" },
  ot_text_buffer_view_command: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_text_buffer_view_set_tab_color: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_text_buffer_view_select: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_text_buffer_view_get_info: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_text_buffer_view_get_selected_text: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_text_buffer_view_get_lines: { args: ["ptr", "buffer", "u32", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_text_buffer_view_measure: { args: ["ptr", "buffer", "u32", "u32", "buffer"], returns: "i32" },
  ot_scene_set_text_view: { args: ["ptr", "buffer", "ptr"], returns: "i32" },
  ot_scene_set_text_view_paint: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_buffer_draw_text_view: { args: ["ptr", "buffer", "ptr", "buffer", "i32", "i32"], returns: "i32" },
  ot_buffer_draw_editor_view: { args: ["ptr", "buffer", "ptr", "buffer", "i32", "i32"], returns: "i32" },
  ot_buffer_draw_scene_body: { args: ["ptr", "buffer", "ptr", "buffer", "i32", "i32"], returns: "i32" },
  ot_scene_frame_acquire_buffer_lease: { args: ["ptr", "buffer", "buffer", "u32", "buffer"], returns: "i32" },
  ot_scene_frame_commit: { args: ["ptr", "buffer", "buffer", "u32", "buffer"], returns: "i32" },
  ot_context_abi_version: { args: [], returns: "u32" },
  ot_context_create: { args: ["buffer", "buffer"], returns: "i32" },
  ot_context_destroy: { args: ["ptr"], returns: "i32" },
  ot_context_get_last_error: { args: ["ptr", "buffer"], returns: "i32" },
  ot_context_drain_diagnostics: { args: ["ptr", "ptr", "u32", "buffer"], returns: "i32" },
  ot_context_get_link_url: { args: ["ptr", "u32", "buffer", "u32", "buffer"], returns: "i32" },
  ot_buffer_create: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_buffer_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_buffer_resize: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_buffer_draw: { args: ["ptr", "buffer", "ptr", "buffer", "ptr", "buffer", "u32", "buffer", "u32"], returns: "i32" },
  ot_buffer_stack: {
    args: ["ptr", "buffer", "ptr", "u32", "i32", "i32", "u32", "u32", "buffer", "buffer"],
    returns: "i32",
  },
  ot_buffer_draw_grid: { args: ["ptr", "buffer", "ptr", "buffer", "buffer", "u32", "buffer", "u32"], returns: "i32" },
  ot_buffer_draw_packed: { args: ["ptr", "buffer", "ptr", "ptr", "u32", "i32", "i32", "u32", "u32"], returns: "i32" },
  ot_buffer_draw_supersample: {
    args: ["ptr", "buffer", "ptr", "ptr", "u32", "i32", "i32", "u32", "u32"],
    returns: "i32",
  },
  ot_buffer_draw_grayscale: {
    args: ["ptr", "buffer", "ptr", "buffer", "u32", "i32", "i32", "u32", "u32", "ptr", "ptr", "u32"],
    returns: "i32",
  },
  ot_buffer_color_matrix: {
    args: ["ptr", "buffer", "ptr", "buffer", "u32", "ptr", "u32", "buffer", "u32"],
    returns: "i32",
  },
  ot_buffer_acquire_lease: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_create: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_attach_renderer: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_attach_renderer_with_env: { args: ["ptr", "buffer", "buffer", "buffer"], returns: "i32" },
  ot_session_render: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_session_resize_renderer: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_session_draw_buffer: { args: ["ptr", "buffer", "buffer", "i32", "i32"], returns: "i32" },
  ot_scene_frame_draw_buffer: { args: ["ptr", "buffer", "buffer", "buffer", "i32", "i32"], returns: "i32" },
  ot_session_set_debug_overlay: { args: ["ptr", "buffer", "u32", "u32"], returns: "i32" },
  ot_session_update_stats: { args: ["ptr", "buffer", "f64", "u32", "f64"], returns: "i32" },
  ot_session_update_memory_stats: { args: ["ptr", "buffer", "u32", "u32", "u32"], returns: "i32" },
  ot_session_dump_hit_grid: { args: ["ptr", "buffer"], returns: "i32" },
  ot_session_get_renderer_state: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_acquire_buffer_lease: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_session_get_link_id: { args: ["ptr", "buffer", "i32", "i32", "buffer"], returns: "i32" },
  ot_buffer_lease_validate: { args: ["ptr", "buffer"], returns: "i32" },
  ot_buffer_lease_release: { args: ["ptr", "buffer"], returns: "i32" },
  ot_buffer_lease_get_real_char_size: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_buffer_lease_write_resolved_chars: {
    args: ["ptr", "buffer", "ptr", "u32", "u32", "ptr", "u32", "buffer"],
    returns: "i32",
  },
  ot_session_setup_terminal: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_suspend: { args: ["ptr", "buffer"], returns: "i32" },
  ot_session_resume: { args: ["ptr", "buffer"], returns: "i32" },
  ot_session_get_terminal_state: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_control: { args: ["ptr", "buffer", "buffer", "ptr", "u32"], returns: "i32" },
  ot_session_get_capabilities: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_clipboard: { args: ["ptr", "buffer", "u32", "buffer", "u32", "buffer"], returns: "i32" },
  ot_session_set_palette_state: { args: ["ptr", "buffer", "buffer", "u32", "buffer", "buffer", "u32"], returns: "i32" },
  ot_session_notification: { args: ["ptr", "buffer", "buffer", "u32", "ptr", "u32", "buffer"], returns: "i32" },
  ot_session_pump: { args: ["ptr", "buffer", "u64", "u32", "buffer"], returns: "i32" },
  ot_session_input_feed: {
    args: ["ptr", "buffer", "ptr", "u32", "u64", "buffer", "u32", "buffer", "u32", "buffer"],
    returns: "i32",
  },
  ot_session_input_expect: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_session_input_reset: { args: ["ptr", "buffer", "u32"], returns: "i32" },
  ot_session_get_write_limit: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_write: { args: ["ptr", "buffer", "ptr", "u32"], returns: "i32" },
  ot_session_read_output: { args: ["ptr", "buffer", "ptr", "u32", "buffer"], returns: "i32" },
  ot_session_drain_output: { args: ["ptr", "buffer", "u32", "buffer", "ptr", "ptr"], returns: "i32" },
  ot_session_drain_stdout: { args: ["ptr", "buffer", "u32", "buffer"], returns: "i32" },
  ot_session_post_stdout: { args: ["ptr", "buffer", "u32", "u32", "buffer", "buffer"], returns: "i32" },
  ot_session_complete_output: { args: ["ptr", "buffer", "buffer", "u32"], returns: "i32" },
  ot_session_close: { args: ["ptr", "buffer"], returns: "i32" },
  ot_session_drop_output: { args: ["ptr", "buffer"], returns: "i32" },
  ot_session_pump_exit: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_terminal_flush_input: { args: [], returns: "i32" },
  ot_session_cancel: { args: ["ptr", "buffer"], returns: "i32" },
  ot_session_get_state: { args: ["ptr", "buffer", "buffer"], returns: "i32" },
  ot_session_destroy: { args: ["ptr", "buffer"], returns: "i32" },
  ot_clipboard_service_create: { args: ["ptr", "u32", "u32", "ptr", "u32"], returns: "i32" },
  ot_clipboard_service_begin_shutdown: { args: ["ptr"], returns: "u8" },
  ot_clipboard_service_poll_shutdown: { args: ["ptr"], returns: "u8" },
  ot_clipboard_service_destroy: { args: ["ptr"], returns: "u8" },
  ot_clipboard_service_drain: { args: ["ptr"], returns: "u8" },
  ot_clipboard_read_operation_start: {
    args: ["ptr", "buffer", "u32", "u8", "u32", "u32", "u32", "u32", "buffer"],
    returns: "u8",
  },
  ot_clipboard_write_operation_start: { args: ["ptr", "buffer", "u32", "u8", "u32", "buffer"], returns: "u8" },
  ot_clipboard_clear_operation_start: { args: ["ptr", "u8", "u32", "buffer"], returns: "u8" },
  ot_clipboard_operation_poll: { args: ["ptr", "buffer"], returns: "u8" },
  ot_clipboard_operation_cancel: { args: ["ptr", "buffer"], returns: "u8" },
  ot_clipboard_operation_result_mime_length: { args: ["ptr", "buffer", "buffer"], returns: "u8" },
  ot_clipboard_operation_result_mime_copy: { args: ["ptr", "buffer", "buffer", "u32"], returns: "u8" },
  ot_clipboard_operation_result_data_length: { args: ["ptr", "buffer", "buffer"], returns: "u8" },
  ot_clipboard_operation_result_data_copy: { args: ["ptr", "buffer", "buffer", "u32"], returns: "u8" },
  ot_clipboard_operation_result_error_code: { args: ["ptr", "buffer", "buffer"], returns: "u8" },
  ot_clipboard_operation_result_diagnostic_length: { args: ["ptr", "buffer", "buffer"], returns: "u8" },
  ot_clipboard_operation_result_diagnostic_copy: { args: ["ptr", "buffer", "buffer", "u32"], returns: "u8" },
  ot_clipboard_operation_destroy: { args: ["ptr", "buffer"], returns: "u8" },
} as const

export const nativeCallbacks = {
  ot_scene_measure_callback: { args: ["u64", "u32", "u32", "f32", "u32", "f32", "u32", "ptr"], returns: "void" },
  ot_edit_event_callback: { args: ["u64", "u32", "u32", "u32"], returns: "void" },
  ot_output_write_callback: { args: ["ptr", "ptr", "u32"], returns: "i64" },
} as const

export const nativeLayouts = {
  ot_handle: {
    size: 16,
    alignment: 8,
    fields: {
      context_id: { offset: 0, size: 8, alignment: 8, type: "u64" },
      slot: { offset: 8, size: 4, alignment: 4, type: "u32" },
      generation: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_slider_options: {
    size: 64,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      orientation: { offset: 8, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
      min: { offset: 16, size: 8, alignment: 8, type: "f64" },
      max: { offset: 24, size: 8, alignment: 8, type: "f64" },
      value: { offset: 32, size: 8, alignment: 8, type: "f64" },
      viewport_size: { offset: 40, size: 8, alignment: 8, type: "f64" },
      foreground: { offset: 48, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 56, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_scene_slider_thumb: {
    size: 24,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      size: { offset: 8, size: 8, alignment: 8, type: "f64" },
      start: { offset: 16, size: 8, alignment: 8, type: "f64" },
    },
  },
  ot_scene_arrow_options: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      direction: { offset: 8, size: 4, alignment: 4, type: "u32" },
      attributes: { offset: 12, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 24, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_scene_text_options: {
    size: 80,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 8, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
      attributes: { offset: 24, size: 4, alignment: 4, type: "u32" },
      wrap_mode: { offset: 28, size: 4, alignment: 4, type: "u32" },
      truncate: { offset: 32, size: 4, alignment: 4, type: "u32" },
      first_line_offset: { offset: 36, size: 4, alignment: 4, type: "u32" },
      scroll_x: { offset: 40, size: 8, alignment: 8, type: "f64" },
      scroll_y: { offset: 48, size: 8, alignment: 8, type: "f64" },
      tab_indicator: { offset: 56, size: 4, alignment: 4, type: "u32" },
      tab_color_set: { offset: 60, size: 4, alignment: 4, type: "u32" },
      tab_color: { offset: 64, size: 8, alignment: 2, type: "[4]u16" },
      text_align: { offset: 72, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_text_selection_options: {
    size: 56,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      operation: { offset: 8, size: 4, alignment: 4, type: "u32" },
      behavior: { offset: 12, size: 4, alignment: 4, type: "u32" },
      anchor_x: { offset: 16, size: 4, alignment: 4, type: "i32" },
      anchor_y: { offset: 20, size: 4, alignment: 4, type: "i32" },
      focus_x: { offset: 24, size: 4, alignment: 4, type: "i32" },
      focus_y: { offset: 28, size: 4, alignment: 4, type: "i32" },
      flags: { offset: 32, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 36, size: 4, alignment: 4, type: "u32" },
      background: { offset: 40, size: 8, alignment: 2, type: "[4]u16" },
      foreground: { offset: 48, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_styled_text_chunk: {
    size: 48,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      byte_count: { offset: 8, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 12, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 24, size: 8, alignment: 2, type: "[4]u16" },
      attributes: { offset: 32, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 36, size: 4, alignment: 4, type: "u32" },
      link_offset: { offset: 40, size: 4, alignment: 4, type: "u32" },
      link_byte_count: { offset: 44, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_text_info: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      byte_count: { offset: 8, size: 4, alignment: 4, type: "u32" },
      text_length: { offset: 12, size: 4, alignment: 4, type: "u32" },
      line_count: { offset: 16, size: 4, alignment: 4, type: "u32" },
      virtual_line_count: { offset: 20, size: 4, alignment: 4, type: "u32" },
      width_cols_max: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_text_line: {
    size: 16,
    alignment: 4,
    fields: {
      start_cols: { offset: 0, size: 4, alignment: 4, type: "u32" },
      width_cols: { offset: 4, size: 4, alignment: 4, type: "u32" },
      source_line: { offset: 8, size: 4, alignment: 4, type: "u32" },
      wrap_index: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_paint_options: {
    size: 80,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      z_index: { offset: 8, size: 4, alignment: 4, type: "i32" },
      opacity: { offset: 12, size: 4, alignment: 4, type: "f32" },
      translate_x: { offset: 16, size: 8, alignment: 8, type: "f64" },
      translate_y: { offset: 24, size: 8, alignment: 8, type: "f64" },
      border_sides: { offset: 32, size: 4, alignment: 4, type: "u32" },
      should_fill: { offset: 36, size: 4, alignment: 4, type: "u32" },
      background: { offset: 40, size: 8, alignment: 2, type: "[4]u16" },
      border_color: { offset: 48, size: 8, alignment: 2, type: "[4]u16" },
      border_style: { offset: 56, size: 4, alignment: 4, type: "u32" },
      focusable: { offset: 60, size: 4, alignment: 4, type: "u32" },
      focused_border_color: { offset: 64, size: 8, alignment: 2, type: "[4]u16" },
      reserved: { offset: 72, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_box_details: {
    size: 76,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      title_alignment: { offset: 8, size: 4, alignment: 4, type: "u32" },
      bottom_title_alignment: { offset: 12, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 16, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 20, size: 4, alignment: 4, type: "u32" },
      title_color: { offset: 24, size: 8, alignment: 2, type: "[4]u16" },
      border_characters: { offset: 32, size: 44, alignment: 4, type: "[11]u32" },
    },
  },
  ot_scene_box_sides: {
    size: 64,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      style_sides: { offset: 8, size: 4, alignment: 4, type: "u32" },
      color_sides: { offset: 12, size: 4, alignment: 4, type: "u32" },
      styles: { offset: 16, size: 16, alignment: 4, type: "[4]u32" },
      left_color: { offset: 32, size: 8, alignment: 2, type: "[4]u16" },
      bottom_color: { offset: 40, size: 8, alignment: 2, type: "[4]u16" },
      right_color: { offset: 48, size: 8, alignment: 2, type: "[4]u16" },
      top_color: { offset: 56, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_scene_style_value: {
    size: 16,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      unit: { offset: 8, size: 4, alignment: 4, type: "u32" },
      value: { offset: 12, size: 4, alignment: 4, type: "f32" },
    },
  },
  ot_scene_layout: {
    size: 48,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      left: { offset: 8, size: 4, alignment: 4, type: "f32" },
      top: { offset: 12, size: 4, alignment: 4, type: "f32" },
      right: { offset: 16, size: 4, alignment: 4, type: "f32" },
      bottom: { offset: 20, size: 4, alignment: 4, type: "f32" },
      width: { offset: 24, size: 4, alignment: 4, type: "f32" },
      height: { offset: 28, size: 4, alignment: 4, type: "f32" },
      screen_x: { offset: 32, size: 8, alignment: 8, type: "f64" },
      screen_y: { offset: 40, size: 8, alignment: 8, type: "f64" },
    },
  },
  ot_scene_stats: {
    size: 224,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      last_frame_time: { offset: 8, size: 8, alignment: 8, type: "f64" },
      average_frame_time: { offset: 16, size: 8, alignment: 8, type: "f64" },
      render_time: { offset: 24, size: 8, alignment: 8, type: "f64" },
      stdout_write_time: { offset: 32, size: 8, alignment: 8, type: "f64" },
      frame_count: { offset: 40, size: 8, alignment: 8, type: "u64" },
      cells_updated: { offset: 48, size: 4, alignment: 4, type: "u32" },
      average_cells_updated: { offset: 52, size: 4, alignment: 4, type: "u32" },
      render_time_valid: { offset: 56, size: 4, alignment: 4, type: "u32" },
      stdout_write_time_valid: { offset: 60, size: 4, alignment: 4, type: "u32" },
      work_frame_id: { offset: 64, size: 8, alignment: 8, type: "u64" },
      candidate_visits: { offset: 72, size: 8, alignment: 8, type: "u64" },
      paint_visits: { offset: 80, size: 8, alignment: 8, type: "u64" },
      view_preparations: { offset: 88, size: 8, alignment: 8, type: "u64" },
      geometry_reads: { offset: 96, size: 8, alignment: 8, type: "u64" },
      yoga_solves: { offset: 104, size: 8, alignment: 8, type: "u64" },
      feedback_operations: { offset: 112, size: 8, alignment: 8, type: "u64" },
      visibility_steps: { offset: 120, size: 8, alignment: 8, type: "u64" },
      viewport_child_refreshes: { offset: 128, size: 8, alignment: 8, type: "u64" },
      overlap_tests: { offset: 136, size: 8, alignment: 8, type: "u64" },
      members_painted: { offset: 144, size: 8, alignment: 8, type: "u64" },
      member_cells: { offset: 152, size: 8, alignment: 8, type: "u64" },
      cells_cleared: { offset: 160, size: 8, alignment: 8, type: "u64" },
      hit_cells_written: { offset: 168, size: 8, alignment: 8, type: "u64" },
      hit_cells_cleared: { offset: 176, size: 8, alignment: 8, type: "u64" },
      hit_cells_compared: { offset: 184, size: 8, alignment: 8, type: "u64" },
      rows_compared: { offset: 192, size: 8, alignment: 8, type: "u64" },
      rows_diffed: { offset: 200, size: 8, alignment: 8, type: "u64" },
      full_path_reasons: { offset: 208, size: 4, alignment: 4, type: "u32" },
      host_requests: { offset: 212, size: 4, alignment: 4, type: "u32" },
      layout_rounds: { offset: 216, size: 4, alignment: 4, type: "u32" },
      damage_rows: { offset: 220, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_cursor_state: {
    size: 48,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      x: { offset: 8, size: 4, alignment: 4, type: "u32" },
      y: { offset: 12, size: 4, alignment: 4, type: "u32" },
      visible: { offset: 16, size: 4, alignment: 4, type: "u32" },
      style: { offset: 20, size: 4, alignment: 4, type: "u32" },
      blinking: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
      r: { offset: 32, size: 4, alignment: 4, type: "f32" },
      g: { offset: 36, size: 4, alignment: 4, type: "f32" },
      b: { offset: 40, size: 4, alignment: 4, type: "f32" },
      a: { offset: 44, size: 4, alignment: 4, type: "f32" },
    },
  },
  ot_scene_hooks: {
    size: 40,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
      generation: { offset: 16, size: 8, alignment: 8, type: "u64" },
      initial_width: { offset: 24, size: 8, alignment: 8, type: "f64" },
      initial_height: { offset: 32, size: 8, alignment: 8, type: "f64" },
    },
  },
  ot_scene_frame_options: {
    size: 36,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      background: { offset: 8, size: 8, alignment: 2, type: "[4]u16" },
      use_mouse: { offset: 16, size: 4, alignment: 4, type: "u32" },
      excluded_hit_num: { offset: 20, size: 4, alignment: 4, type: "u32" },
      max_layout_rounds: { offset: 24, size: 4, alignment: 4, type: "u32" },
      max_host_requests: { offset: 28, size: 4, alignment: 4, type: "u32" },
      preserve_unwritten: { offset: 32, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_frame_request: {
    size: 112,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      session: { offset: 8, size: 16, alignment: 8, type: "ot_handle" },
      root: { offset: 24, size: 16, alignment: 8, type: "ot_handle" },
      node: { offset: 40, size: 16, alignment: 8, type: "ot_handle" },
      frame_id: { offset: 56, size: 8, alignment: 8, type: "u64" },
      request_id: { offset: 64, size: 8, alignment: 8, type: "u64" },
      layout_epoch: { offset: 72, size: 8, alignment: 8, type: "u64" },
      hook_generation: { offset: 80, size: 8, alignment: 8, type: "u64" },
      kind: { offset: 88, size: 4, alignment: 4, type: "u32" },
      num: { offset: 92, size: 4, alignment: 4, type: "u32" },
      width: { offset: 96, size: 4, alignment: 4, type: "u32" },
      height: { offset: 100, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 104, size: 8, alignment: 4, type: "[2]u32" },
    },
  },
  ot_scene_frame_geometry: {
    size: 112,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
      paint: { offset: 16, size: 48, alignment: 8, type: "ot_scene_layout" },
      public_layout: { offset: 64, size: 48, alignment: 8, type: "ot_scene_layout" },
    },
  },
  ot_scene_paint_slot: {
    size: 152,
    alignment: 8,
    fields: {
      node: { offset: 0, size: 16, alignment: 8, type: "ot_handle" },
      hook_generation: { offset: 16, size: 8, alignment: 8, type: "u64" },
      num: { offset: 24, size: 4, alignment: 4, type: "u32" },
      hooks: { offset: 28, size: 4, alignment: 4, type: "u32" },
      clip_x: { offset: 32, size: 4, alignment: 4, type: "i32" },
      clip_y: { offset: 36, size: 4, alignment: 4, type: "i32" },
      clip_width: { offset: 40, size: 4, alignment: 4, type: "u32" },
      clip_height: { offset: 44, size: 4, alignment: 4, type: "u32" },
      opacity: { offset: 48, size: 4, alignment: 4, type: "f32" },
      flags: { offset: 52, size: 4, alignment: 4, type: "u32" },
      paint: { offset: 56, size: 48, alignment: 8, type: "ot_scene_layout" },
      public_layout: { offset: 104, size: 48, alignment: 8, type: "ot_scene_layout" },
    },
  },
  ot_scene_property_update: {
    size: 24,
    alignment: 8,
    fields: {
      node: { offset: 0, size: 16, alignment: 8, type: "ot_handle" },
      fields: { offset: 16, size: 4, alignment: 4, type: "u32" },
      size_bytes: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_style_property: {
    size: 16,
    alignment: 4,
    fields: {
      group: { offset: 0, size: 1, alignment: 1, type: "u8" },
      kind: { offset: 1, size: 1, alignment: 1, type: "u8" },
      edge: { offset: 2, size: 1, alignment: 1, type: "u8" },
      unit: { offset: 3, size: 1, alignment: 1, type: "u8" },
      flags: { offset: 4, size: 4, alignment: 4, type: "u32" },
      value: { offset: 8, size: 4, alignment: 4, type: "f32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_scroll_bar_options: {
    size: 40,
    alignment: 4,
    fields: {
      policy: { offset: 0, size: 4, alignment: 4, type: "u32" },
      placement: { offset: 4, size: 4, alignment: 4, type: "u32" },
      thickness: { offset: 8, size: 4, alignment: 4, type: "u32" },
      gap: { offset: 12, size: 4, alignment: 4, type: "u32" },
      arrows: { offset: 16, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 20, size: 4, alignment: 4, type: "u32" },
      track_foreground: { offset: 24, size: 8, alignment: 2, type: "[4]u16" },
      track_background: { offset: 32, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_scene_scroll_options: {
    size: 144,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      axes: { offset: 8, size: 4, alignment: 4, type: "u32" },
      follow: { offset: 12, size: 4, alignment: 4, type: "u32" },
      culling: { offset: 16, size: 4, alignment: 4, type: "u32" },
      fills: { offset: 20, size: 4, alignment: 4, type: "u32" },
      padding: { offset: 24, size: 16, alignment: 4, type: "[4]f32" },
      wrapper_background: { offset: 40, size: 8, alignment: 2, type: "[4]u16" },
      viewport_background: { offset: 48, size: 8, alignment: 2, type: "[4]u16" },
      content_background: { offset: 56, size: 8, alignment: 2, type: "[4]u16" },
      bars: { offset: 64, size: 80, alignment: 4, type: "[2]ot_scene_scroll_bar_options" },
    },
  },
  ot_scene_scroll_bar_state: {
    size: 120,
    alignment: 8,
    fields: {
      visible: { offset: 0, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 4, size: 4, alignment: 4, type: "u32" },
      track: { offset: 8, size: 32, alignment: 8, type: "[4]f64" },
      start_arrow: { offset: 40, size: 32, alignment: 8, type: "[4]f64" },
      end_arrow: { offset: 72, size: 32, alignment: 8, type: "[4]f64" },
      thumb_start: { offset: 104, size: 8, alignment: 8, type: "f64" },
      thumb_size: { offset: 112, size: 8, alignment: 8, type: "f64" },
    },
  },
  ot_scene_scroll_state: {
    size: 360,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      stuck: { offset: 8, size: 4, alignment: 4, type: "u32" },
      changes: { offset: 12, size: 4, alignment: 4, type: "u32" },
      generation: { offset: 16, size: 8, alignment: 8, type: "u64" },
      offset: { offset: 24, size: 16, alignment: 8, type: "[2]f64" },
      max: { offset: 40, size: 16, alignment: 8, type: "[2]f64" },
      content: { offset: 56, size: 32, alignment: 8, type: "[4]f64" },
      viewport: { offset: 88, size: 32, alignment: 8, type: "[4]f64" },
      bars: { offset: 120, size: 240, alignment: 8, type: "[2]ot_scene_scroll_bar_state" },
    },
  },
  ot_session_options: {
    size: 32,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      chunk_size: { offset: 8, size: 4, alignment: 4, type: "u32" },
      span_capacity: { offset: 12, size: 4, alignment: 4, type: "u32" },
      max_bytes: { offset: 16, size: 8, alignment: 8, type: "u64" },
      control_capacity: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_output_ticket: {
    size: 32,
    alignment: 8,
    fields: {
      session: { offset: 0, size: 16, alignment: 8, type: "ot_handle" },
      request_id: { offset: 16, size: 8, alignment: 8, type: "u64" },
      byte_count: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_session_renderer_options: {
    size: 24,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      width: { offset: 8, size: 4, alignment: 4, type: "u32" },
      height: { offset: 12, size: 4, alignment: 4, type: "u32" },
      remote: { offset: 16, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_session_renderer_env_options: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      width: { offset: 8, size: 4, alignment: 4, type: "u32" },
      height: { offset: 12, size: 4, alignment: 4, type: "u32" },
      remote_mode: { offset: 16, size: 4, alignment: 4, type: "u32" },
      entry_count: { offset: 20, size: 4, alignment: 4, type: "u32" },
      byte_count: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_split_snapshot: {
    size: 24,
    alignment: 8,
    fields: {
      buffer: { offset: 0, size: 16, alignment: 8, type: "ot_handle" },
      row_columns: { offset: 16, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_split_control: {
    size: 36,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      command: { offset: 8, size: 4, alignment: 4, type: "u32" },
      arguments: { offset: 12, size: 24, alignment: 4, type: "[6]u32" },
    },
  },
  ot_session_renderer_state: {
    size: 40,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      width: { offset: 8, size: 4, alignment: 4, type: "u32" },
      height: { offset: 12, size: 4, alignment: 4, type: "u32" },
      frame_count: { offset: 16, size: 8, alignment: 8, type: "u64" },
      frame_pending: { offset: 24, size: 4, alignment: 4, type: "u32" },
      image_uploads_pending: { offset: 28, size: 4, alignment: 4, type: "u32" },
      dropped_frames: { offset: 32, size: 4, alignment: 4, type: "u32" },
      dropped_frame_bytes: { offset: 36, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_buffer_options: {
    size: 24,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      width: { offset: 8, size: 4, alignment: 4, type: "u32" },
      height: { offset: 12, size: 4, alignment: 4, type: "u32" },
      width_method: { offset: 16, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_unicode_char: {
    size: 8,
    alignment: 4,
    fields: {
      width: { offset: 0, size: 4, alignment: 4, type: "u32" },
      character: { offset: 4, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_embedded_terminal_options: {
    size: 24,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      cols: { offset: 8, size: 4, alignment: 4, type: "u32" },
      rows: { offset: 12, size: 4, alignment: 4, type: "u32" },
      max_scrollback: { offset: 16, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_embedded_terminal_cursor: {
    size: 56,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      x: { offset: 8, size: 4, alignment: 4, type: "u32" },
      y: { offset: 12, size: 4, alignment: 4, type: "u32" },
      has_value: { offset: 16, size: 4, alignment: 4, type: "u32" },
      visible: { offset: 20, size: 4, alignment: 4, type: "u32" },
      blinking: { offset: 24, size: 4, alignment: 4, type: "u32" },
      wide_tail: { offset: 28, size: 4, alignment: 4, type: "u32" },
      style: { offset: 32, size: 4, alignment: 4, type: "u32" },
      color_has_value: { offset: 36, size: 4, alignment: 4, type: "u32" },
      color_r: { offset: 40, size: 4, alignment: 4, type: "u32" },
      color_g: { offset: 44, size: 4, alignment: 4, type: "u32" },
      color_b: { offset: 48, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 52, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_embedded_terminal_scrollbar: {
    size: 24,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      offset: { offset: 8, size: 4, alignment: 4, type: "u32" },
      total: { offset: 12, size: 4, alignment: 4, type: "u32" },
      visible: { offset: 16, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_embedded_terminal_key: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      action: { offset: 8, size: 4, alignment: 4, type: "u32" },
      composing: { offset: 12, size: 4, alignment: 4, type: "u32" },
      mods: { offset: 16, size: 4, alignment: 4, type: "u32" },
      consumed_mods: { offset: 20, size: 4, alignment: 4, type: "u32" },
      unshifted_codepoint: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_embedded_terminal_mouse: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      action: { offset: 8, size: 4, alignment: 4, type: "u32" },
      button: { offset: 12, size: 4, alignment: 4, type: "i32" },
      mods: { offset: 16, size: 4, alignment: 4, type: "u32" },
      any_button_pressed: { offset: 20, size: 4, alignment: 4, type: "u32" },
      x: { offset: 24, size: 4, alignment: 4, type: "f32" },
      y: { offset: 28, size: 4, alignment: 4, type: "f32" },
    },
  },
  ot_edit_buffer_options: {
    size: 16,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      width_method: { offset: 8, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_edit_buffer_info: {
    size: 48,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      content_epoch: { offset: 8, size: 8, alignment: 8, type: "u64" },
      byte_count: { offset: 16, size: 4, alignment: 4, type: "u32" },
      line_count: { offset: 20, size: 4, alignment: 4, type: "u32" },
      cursor_row: { offset: 24, size: 4, alignment: 4, type: "u32" },
      cursor_col: { offset: 28, size: 4, alignment: 4, type: "u32" },
      cursor_offset: { offset: 32, size: 4, alignment: 4, type: "u32" },
      can_undo: { offset: 36, size: 4, alignment: 4, type: "u32" },
      can_redo: { offset: 40, size: 4, alignment: 4, type: "u32" },
      tab_width: { offset: 44, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_editor_options: {
    size: 40,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      show_cursor: { offset: 8, size: 4, alignment: 4, type: "u32" },
      style: { offset: 12, size: 4, alignment: 4, type: "u32" },
      blinking: { offset: 16, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 20, size: 4, alignment: 4, type: "u32" },
      color: { offset: 24, size: 8, alignment: 2, type: "[4]u16" },
      mouse_pointer: { offset: 32, size: 4, alignment: 4, type: "u32" },
      reserved2: { offset: 36, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_edit_position: {
    size: 24,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      valid: { offset: 8, size: 4, alignment: 4, type: "u32" },
      row: { offset: 12, size: 4, alignment: 4, type: "u32" },
      col: { offset: 16, size: 4, alignment: 4, type: "u32" },
      offset: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_editor_style: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      attributes: { offset: 12, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 24, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_edit_highlight: {
    size: 20,
    alignment: 4,
    fields: {
      start: { offset: 0, size: 4, alignment: 4, type: "u32" },
      end: { offset: 4, size: 4, alignment: 4, type: "u32" },
      style_id: { offset: 8, size: 4, alignment: 4, type: "u32" },
      priority: { offset: 12, size: 4, alignment: 4, type: "u32" },
      ref: { offset: 16, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_highlight_run: {
    size: 12,
    alignment: 4,
    fields: {
      start_byte: { offset: 0, size: 4, alignment: 4, type: "u32" },
      end_byte: { offset: 4, size: 4, alignment: 4, type: "u32" },
      group_set: { offset: 8, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_edit_mark: {
    size: 76,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      id: { offset: 8, size: 4, alignment: 4, type: "u32" },
      kind: { offset: 12, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 16, size: 4, alignment: 4, type: "u32" },
      style: { offset: 20, size: 4, alignment: 4, type: "u32" },
      value: { offset: 24, size: 32, alignment: 4, type: "ot_editor_style" },
      priority: { offset: 56, size: 4, alignment: 4, type: "u32" },
      start: { offset: 60, size: 4, alignment: 4, type: "u32" },
      end: { offset: 64, size: 4, alignment: 4, type: "u32" },
      start_byte: { offset: 68, size: 4, alignment: 4, type: "u32" },
      end_byte: { offset: 72, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_markdown_options: {
    size: 296,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      source_byte_limit: { offset: 12, size: 4, alignment: 4, type: "u32" },
      syntax_style: { offset: 16, size: 16, alignment: 8, type: "ot_handle" },
      hook_filter_byte_count: { offset: 32, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 36, size: 4, alignment: 4, type: "u32" },
      hook_filter: { offset: 40, size: 256, alignment: 1, type: "[256]u8" },
    },
  },
  ot_markdown_result: {
    size: 12,
    alignment: 4,
    fields: {
      changed_block_count: { offset: 0, size: 4, alignment: 4, type: "u32" },
      committed_top_level_count: { offset: 4, size: 4, alignment: 4, type: "u32" },
      removed_from_index: { offset: 8, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_markdown_block: {
    size: 32,
    alignment: 4,
    fields: {
      index: { offset: 0, size: 4, alignment: 4, type: "u32" },
      parent_index: { offset: 4, size: 4, alignment: 4, type: "u32" },
      kind: { offset: 8, size: 2, alignment: 2, type: "u16" },
      flags: { offset: 10, size: 2, alignment: 2, type: "u16" },
      source_start_byte: { offset: 12, size: 4, alignment: 4, type: "u32" },
      source_end_byte: { offset: 16, size: 4, alignment: 4, type: "u32" },
      info_start_byte: { offset: 20, size: 4, alignment: 4, type: "u32" },
      info_end_byte: { offset: 24, size: 4, alignment: 4, type: "u32" },
      number: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_editor_viewport: {
    size: 24,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      x: { offset: 8, size: 4, alignment: 4, type: "u32" },
      y: { offset: 12, size: 4, alignment: 4, type: "u32" },
      width: { offset: 16, size: 4, alignment: 4, type: "u32" },
      height: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_editor_selection: {
    size: 72,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      operation: { offset: 8, size: 4, alignment: 4, type: "u32" },
      behavior: { offset: 12, size: 4, alignment: 4, type: "u32" },
      start: { offset: 16, size: 4, alignment: 4, type: "u32" },
      end: { offset: 20, size: 4, alignment: 4, type: "u32" },
      anchor_x: { offset: 24, size: 4, alignment: 4, type: "i32" },
      anchor_y: { offset: 28, size: 4, alignment: 4, type: "i32" },
      focus_x: { offset: 32, size: 4, alignment: 4, type: "i32" },
      focus_y: { offset: 36, size: 4, alignment: 4, type: "i32" },
      update_cursor: { offset: 40, size: 4, alignment: 4, type: "u32" },
      follow_cursor: { offset: 44, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 48, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 52, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 56, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 64, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_editor_view_info: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      virtual_line_count: { offset: 8, size: 4, alignment: 4, type: "u32" },
      total_virtual_line_count: { offset: 12, size: 4, alignment: 4, type: "u32" },
      selection_present: { offset: 16, size: 4, alignment: 4, type: "u32" },
      selection_start: { offset: 20, size: 4, alignment: 4, type: "u32" },
      selection_end: { offset: 24, size: 4, alignment: 4, type: "u32" },
      selection_occupancy: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_editor_position: {
    size: 28,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      visual_row: { offset: 8, size: 4, alignment: 4, type: "u32" },
      visual_col: { offset: 12, size: 4, alignment: 4, type: "u32" },
      logical_row: { offset: 16, size: 4, alignment: 4, type: "u32" },
      logical_col: { offset: 20, size: 4, alignment: 4, type: "u32" },
      offset: { offset: 24, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_editor_measure: {
    size: 16,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      line_count: { offset: 8, size: 4, alignment: 4, type: "u32" },
      width_cols_max: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_image_info: {
    size: 32,
    alignment: 4,
    fields: {
      width: { offset: 0, size: 4, alignment: 4, type: "u32" },
      height: { offset: 4, size: 4, alignment: 4, type: "u32" },
      source_width: { offset: 8, size: 4, alignment: 4, type: "u32" },
      source_height: { offset: 12, size: 4, alignment: 4, type: "u32" },
      format: { offset: 16, size: 4, alignment: 4, type: "u32" },
      color_status: { offset: 20, size: 4, alignment: 4, type: "u32" },
      orientation: { offset: 24, size: 4, alignment: 4, type: "u32" },
      has_alpha: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_image_pixels: {
    size: 32,
    alignment: 8,
    fields: {
      lease: { offset: 0, size: 16, alignment: 8, type: "ot_handle" },
      pixels: { offset: 16, size: 8, alignment: 8, type: "u64" },
      byte_count: { offset: 24, size: 8, alignment: 8, type: "u64" },
    },
  },
  ot_video_info: {
    size: 32,
    alignment: 8,
    fields: {
      duration_us: { offset: 0, size: 8, alignment: 8, type: "i64" },
      width: { offset: 8, size: 4, alignment: 4, type: "u32" },
      height: { offset: 12, size: 4, alignment: 4, type: "u32" },
      fps_num: { offset: 16, size: 4, alignment: 4, type: "u32" },
      fps_den: { offset: 20, size: 4, alignment: 4, type: "u32" },
      has_audio: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_video_state: {
    size: 24,
    alignment: 8,
    fields: {
      current_time_us: { offset: 0, size: 8, alignment: 8, type: "i64" },
      frame_pts_us: { offset: 8, size: 8, alignment: 8, type: "i64" },
      flags: { offset: 16, size: 4, alignment: 4, type: "u32" },
      quality_tier: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_image_draw_options: {
    size: 64,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      protocol: { offset: 12, size: 4, alignment: 4, type: "u32" },
      x: { offset: 16, size: 4, alignment: 4, type: "i32" },
      y: { offset: 20, size: 4, alignment: 4, type: "i32" },
      width: { offset: 24, size: 4, alignment: 4, type: "u32" },
      height: { offset: 28, size: 4, alignment: 4, type: "u32" },
      pixel_width: { offset: 32, size: 4, alignment: 4, type: "u32" },
      pixel_height: { offset: 36, size: 4, alignment: 4, type: "u32" },
      source_x: { offset: 40, size: 4, alignment: 4, type: "u32" },
      source_y: { offset: 44, size: 4, alignment: 4, type: "u32" },
      source_width: { offset: 48, size: 4, alignment: 4, type: "u32" },
      source_height: { offset: 52, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 56, size: 8, alignment: 4, type: "[2]u32" },
    },
  },
  ot_session_kitty_image_transport: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      requested: { offset: 8, size: 4, alignment: 4, type: "u32" },
      effective: { offset: 12, size: 4, alignment: 4, type: "u32" },
      file_state: { offset: 16, size: 4, alignment: 4, type: "u32" },
      fallback: { offset: 20, size: 4, alignment: 4, type: "u32" },
      pending_files: { offset: 24, size: 4, alignment: 4, type: "u32" },
      pending_bytes: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_text_buffer_info: {
    size: 40,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      content_epoch: { offset: 8, size: 8, alignment: 8, type: "u64" },
      byte_count: { offset: 16, size: 4, alignment: 4, type: "u32" },
      text_length: { offset: 20, size: 4, alignment: 4, type: "u32" },
      line_count: { offset: 24, size: 4, alignment: 4, type: "u32" },
      highlight_count: { offset: 28, size: 4, alignment: 4, type: "u32" },
      tab_width: { offset: 32, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 36, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_text_buffer_replacement: {
    size: 56,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      buffer: { offset: 8, size: 16, alignment: 8, type: "ot_handle" },
      view: { offset: 24, size: 16, alignment: 8, type: "ot_handle" },
      byte_offset: { offset: 40, size: 4, alignment: 4, type: "u32" },
      byte_count: { offset: 44, size: 4, alignment: 4, type: "u32" },
      chunk_offset: { offset: 48, size: 4, alignment: 4, type: "u32" },
      chunk_count: { offset: 52, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_text_buffer_replacement_info: {
    size: 8,
    alignment: 4,
    fields: {
      text_length: { offset: 0, size: 4, alignment: 4, type: "u32" },
      byte_count: { offset: 4, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_buffer_draw_header: {
    size: 16,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      operation: { offset: 8, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_buffer_draw_clear: {
    size: 24,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 16, alignment: 4, type: "ot_buffer_draw_header" },
      background: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_buffer_draw_fill: {
    size: 40,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 16, alignment: 4, type: "ot_buffer_draw_header" },
      x: { offset: 16, size: 4, alignment: 4, type: "i32" },
      y: { offset: 20, size: 4, alignment: 4, type: "i32" },
      width: { offset: 24, size: 4, alignment: 4, type: "u32" },
      height: { offset: 28, size: 4, alignment: 4, type: "u32" },
      background: { offset: 32, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_buffer_draw_text_record: {
    size: 48,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 16, alignment: 4, type: "ot_buffer_draw_header" },
      x: { offset: 16, size: 4, alignment: 4, type: "i32" },
      y: { offset: 20, size: 4, alignment: 4, type: "i32" },
      attributes: { offset: 24, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 28, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 36, size: 8, alignment: 2, type: "[4]u16" },
      max_width: { offset: 44, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_buffer_draw_cell: {
    size: 48,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 16, alignment: 4, type: "ot_buffer_draw_header" },
      x: { offset: 16, size: 4, alignment: 4, type: "i32" },
      y: { offset: 20, size: 4, alignment: 4, type: "i32" },
      character: { offset: 24, size: 4, alignment: 4, type: "u32" },
      attributes: { offset: 28, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 32, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 40, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_buffer_draw_box: {
    size: 104,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 16, alignment: 4, type: "ot_buffer_draw_header" },
      x: { offset: 16, size: 4, alignment: 4, type: "i32" },
      y: { offset: 20, size: 4, alignment: 4, type: "i32" },
      width: { offset: 24, size: 4, alignment: 4, type: "u32" },
      height: { offset: 28, size: 4, alignment: 4, type: "u32" },
      packed_options: { offset: 32, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 36, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 44, size: 8, alignment: 2, type: "[4]u16" },
      title_color: { offset: 52, size: 8, alignment: 2, type: "[4]u16" },
      border_chars: { offset: 60, size: 44, alignment: 4, type: "[11]u32" },
    },
  },
  ot_buffer_draw_compose: {
    size: 40,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 16, alignment: 4, type: "ot_buffer_draw_header" },
      x: { offset: 16, size: 4, alignment: 4, type: "i32" },
      y: { offset: 20, size: 4, alignment: 4, type: "i32" },
      source_x: { offset: 24, size: 4, alignment: 4, type: "u32" },
      source_y: { offset: 28, size: 4, alignment: 4, type: "u32" },
      source_width: { offset: 32, size: 4, alignment: 4, type: "u32" },
      source_height: { offset: 36, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_buffer_draw_alpha: {
    size: 20,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 16, alignment: 4, type: "ot_buffer_draw_header" },
      enabled: { offset: 16, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_buffer_grid_options: {
    size: 76,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 24, size: 8, alignment: 2, type: "[4]u16" },
      border_chars: { offset: 32, size: 44, alignment: 4, type: "[11]u32" },
    },
  },
  ot_buffer_lease_snapshot: {
    size: 80,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      lease: { offset: 8, size: 16, alignment: 8, type: "ot_handle" },
      width: { offset: 24, size: 4, alignment: 4, type: "u32" },
      height: { offset: 28, size: 4, alignment: 4, type: "u32" },
      generation: { offset: 32, size: 8, alignment: 8, type: "u64" },
      char_ptr: { offset: 40, size: 8, alignment: 8, type: "u64" },
      fg_ptr: { offset: 48, size: 8, alignment: 8, type: "u64" },
      bg_ptr: { offset: 56, size: 8, alignment: 8, type: "u64" },
      attributes_ptr: { offset: 64, size: 8, alignment: 8, type: "u64" },
      reserved: { offset: 72, size: 8, alignment: 8, type: "u64" },
    },
  },
  ot_session_terminal_options: {
    size: 16,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      kitty_keyboard_flags: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_session_control_options: {
    size: 20,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      kind: { offset: 8, size: 4, alignment: 4, type: "u32" },
      argument: { offset: 12, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 16, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_session_cursor_update: {
    size: 24,
    alignment: 4,
    fields: {
      fields: { offset: 0, size: 4, alignment: 4, type: "u32" },
      x: { offset: 4, size: 4, alignment: 4, type: "i32" },
      y: { offset: 8, size: 4, alignment: 4, type: "i32" },
      visible: { offset: 12, size: 1, alignment: 1, type: "u8" },
      style: { offset: 13, size: 1, alignment: 1, type: "u8" },
      blinking: { offset: 14, size: 1, alignment: 1, type: "u8" },
      mouse_pointer: { offset: 15, size: 1, alignment: 1, type: "u8" },
      color: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_session_program_status: {
    size: 32,
    alignment: 4,
    fields: {
      state: { offset: 0, size: 4, alignment: 4, type: "u32" },
      kind: { offset: 4, size: 4, alignment: 4, type: "u32" },
      fields: { offset: 8, size: 4, alignment: 4, type: "u32" },
      progress: { offset: 12, size: 4, alignment: 4, type: "u32" },
      id_len: { offset: 16, size: 4, alignment: 4, type: "u32" },
      app_len: { offset: 20, size: 4, alignment: 4, type: "u32" },
      title_len: { offset: 24, size: 4, alignment: 4, type: "u32" },
      message_len: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_session_program_resume: {
    size: 32,
    alignment: 8,
    fields: {
      time: { offset: 0, size: 8, alignment: 8, type: "u64" },
      pid: { offset: 8, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 12, size: 4, alignment: 4, type: "u32" },
      token_len: { offset: 16, size: 4, alignment: 4, type: "u32" },
      cwd_len: { offset: 20, size: 4, alignment: 4, type: "u32" },
      argc: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_session_capabilities: {
    size: 144,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      width_method: { offset: 12, size: 4, alignment: 4, type: "u32" },
      multiplexer: { offset: 16, size: 4, alignment: 4, type: "u32" },
      image_protocol: { offset: 20, size: 4, alignment: 4, type: "u32" },
      osc52_support: { offset: 24, size: 4, alignment: 4, type: "u32" },
      kitty_keyboard_flags: { offset: 28, size: 4, alignment: 4, type: "u32" },
      term_name_len: { offset: 32, size: 4, alignment: 4, type: "u32" },
      term_version_len: { offset: 36, size: 4, alignment: 4, type: "u32" },
      term_from_xtversion: { offset: 40, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 44, size: 4, alignment: 4, type: "u32" },
      term_name: { offset: 48, size: 64, alignment: 1, type: "[64]u8" },
      term_version: { offset: 112, size: 32, alignment: 1, type: "[32]u8" },
    },
  },
  ot_session_pump_result: {
    size: 24,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      status: { offset: 8, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
      deadline_ns: { offset: 16, size: 8, alignment: 8, type: "u64" },
    },
  },
  ot_input_event: {
    size: 32,
    alignment: 4,
    fields: {
      kind: { offset: 0, size: 1, alignment: 1, type: "u8" },
      action: { offset: 1, size: 1, alignment: 1, type: "u8" },
      modifiers: { offset: 2, size: 1, alignment: 1, type: "u8" },
      flags: { offset: 3, size: 1, alignment: 1, type: "u8" },
      code: { offset: 4, size: 4, alignment: 4, type: "u32" },
      base_code: { offset: 8, size: 4, alignment: 4, type: "u32" },
      x: { offset: 12, size: 2, alignment: 2, type: "u16" },
      y: { offset: 14, size: 2, alignment: 2, type: "u16" },
      raw_offset: { offset: 16, size: 4, alignment: 4, type: "u32" },
      raw_len: { offset: 20, size: 4, alignment: 4, type: "u32" },
      text_offset: { offset: 24, size: 4, alignment: 4, type: "u32" },
      text_len: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_input_drain: {
    size: 32,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      consumed: { offset: 8, size: 4, alignment: 4, type: "u32" },
      count: { offset: 12, size: 4, alignment: 4, type: "u32" },
      payload_len: { offset: 16, size: 4, alignment: 4, type: "u32" },
      discarded: { offset: 20, size: 4, alignment: 4, type: "u32" },
      deadline_ns: { offset: 24, size: 8, alignment: 8, type: "u64" },
    },
  },
  ot_context_options: {
    size: 32,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      object_capacity: { offset: 12, size: 4, alignment: 4, type: "u32" },
      render_cells_max: { offset: 16, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 20, size: 12, alignment: 4, type: "[3]u32" },
    },
  },
  ot_context_error: {
    size: 16,
    alignment: 4,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      status: { offset: 8, size: 4, alignment: 4, type: "i32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_diagnostic: {
    size: 4112,
    alignment: 4,
    fields: {
      level: { offset: 0, size: 4, alignment: 4, type: "u32" },
      message_len: { offset: 4, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 8, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 12, size: 4, alignment: 4, type: "u32" },
      message: { offset: 16, size: 4096, alignment: 1, type: "[4096]u8" },
    },
  },
  ot_diagnostic_drain: {
    size: 24,
    alignment: 8,
    fields: {
      struct_size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      abi_version: { offset: 4, size: 4, alignment: 4, type: "u32" },
      count: { offset: 8, size: 4, alignment: 4, type: "u32" },
      remaining: { offset: 12, size: 4, alignment: 4, type: "u32" },
      dropped: { offset: 16, size: 8, alignment: 8, type: "u64" },
    },
  },
  ot_scene_record_header: {
    size: 8,
    alignment: 4,
    fields: {
      size: { offset: 0, size: 4, alignment: 4, type: "u32" },
      operation: { offset: 4, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_record_slot: {
    size: 16,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      slot: { offset: 8, size: 4, alignment: 4, type: "u32" },
      phase: { offset: 12, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_record_draw: {
    size: 32,
    alignment: 8,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      source: { offset: 8, size: 16, alignment: 8, type: "ot_handle" },
      text_length: { offset: 24, size: 4, alignment: 4, type: "u32" },
      bottom_length: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_record_stack: {
    size: 32,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      operation: { offset: 8, size: 4, alignment: 4, type: "u32" },
      x: { offset: 12, size: 4, alignment: 4, type: "i32" },
      y: { offset: 16, size: 4, alignment: 4, type: "i32" },
      width: { offset: 20, size: 4, alignment: 4, type: "u32" },
      height: { offset: 24, size: 4, alignment: 4, type: "u32" },
      opacity: { offset: 28, size: 4, alignment: 4, type: "f32" },
    },
  },
  ot_scene_record_grid: {
    size: 92,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      options: { offset: 8, size: 76, alignment: 4, type: "ot_buffer_grid_options" },
      column_count: { offset: 84, size: 4, alignment: 4, type: "u32" },
      row_count: { offset: 88, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_record_packed: {
    size: 32,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      x: { offset: 8, size: 4, alignment: 4, type: "i32" },
      y: { offset: 12, size: 4, alignment: 4, type: "i32" },
      width: { offset: 16, size: 4, alignment: 4, type: "u32" },
      height: { offset: 20, size: 4, alignment: 4, type: "u32" },
      byte_count: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_record_supersample: {
    size: 32,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      x: { offset: 8, size: 4, alignment: 4, type: "i32" },
      y: { offset: 12, size: 4, alignment: 4, type: "i32" },
      format: { offset: 16, size: 4, alignment: 4, type: "u32" },
      stride: { offset: 20, size: 4, alignment: 4, type: "u32" },
      byte_count: { offset: 24, size: 4, alignment: 4, type: "u32" },
      reserved: { offset: 28, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_record_grayscale: {
    size: 48,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      x: { offset: 8, size: 4, alignment: 4, type: "i32" },
      y: { offset: 12, size: 4, alignment: 4, type: "i32" },
      width: { offset: 16, size: 4, alignment: 4, type: "u32" },
      height: { offset: 20, size: 4, alignment: 4, type: "u32" },
      flags: { offset: 24, size: 4, alignment: 4, type: "u32" },
      sample_count: { offset: 28, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 32, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 40, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_scene_record_color_matrix: {
    size: 88,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      matrix: { offset: 8, size: 64, alignment: 4, type: "[16]f32" },
      strength: { offset: 72, size: 4, alignment: 4, type: "f32" },
      channel: { offset: 76, size: 4, alignment: 4, type: "u32" },
      has_mask: { offset: 80, size: 4, alignment: 4, type: "u32" },
      mask_count: { offset: 84, size: 4, alignment: 4, type: "u32" },
    },
  },
  ot_scene_record_view: {
    size: 32,
    alignment: 8,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      source: { offset: 8, size: 16, alignment: 8, type: "ot_handle" },
      x: { offset: 24, size: 4, alignment: 4, type: "i32" },
      y: { offset: 28, size: 4, alignment: 4, type: "i32" },
    },
  },
  ot_scene_record_image: {
    size: 88,
    alignment: 8,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      image: { offset: 8, size: 16, alignment: 8, type: "ot_handle" },
      options: { offset: 24, size: 64, alignment: 4, type: "ot_image_draw_options" },
    },
  },
  ot_scene_record_unicode: {
    size: 56,
    alignment: 8,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      unicode: { offset: 8, size: 16, alignment: 8, type: "ot_handle" },
      index: { offset: 24, size: 4, alignment: 4, type: "u32" },
      x: { offset: 28, size: 4, alignment: 4, type: "i32" },
      y: { offset: 32, size: 4, alignment: 4, type: "i32" },
      attributes: { offset: 36, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 40, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 48, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_scene_cell: {
    size: 24,
    alignment: 4,
    fields: {
      character: { offset: 0, size: 4, alignment: 4, type: "u32" },
      attributes: { offset: 4, size: 4, alignment: 4, type: "u32" },
      foreground: { offset: 8, size: 8, alignment: 2, type: "[4]u16" },
      background: { offset: 16, size: 8, alignment: 2, type: "[4]u16" },
    },
  },
  ot_scene_record_cells: {
    size: 24,
    alignment: 4,
    fields: {
      header: { offset: 0, size: 8, alignment: 4, type: "ot_scene_record_header" },
      x: { offset: 8, size: 4, alignment: 4, type: "i32" },
      y: { offset: 12, size: 4, alignment: 4, type: "i32" },
      width: { offset: 16, size: 4, alignment: 4, type: "u32" },
      count: { offset: 20, size: 4, alignment: 4, type: "u32" },
    },
  },
} as const

export const nativeConstants = {
  OT_CONTEXT_ABI_VERSION: 2,
  OT_OK: 0,
  OT_INVALID_ARGUMENT: -1,
  OT_UNSUPPORTED_VERSION: -2,
  OT_OUT_OF_MEMORY: -3,
  OT_WRONG_THREAD: -4,
  OT_INTERNAL_ERROR: -5,
  OT_CONTEXT_BUSY: -6,
  OT_WRONG_CONTEXT: -7,
  OT_WRONG_KIND: -8,
  OT_STALE_HANDLE: -9,
  OT_WRONG_SESSION: -10,
  OT_OUTPUT_BACKPRESSURE: -11,
  OT_SESSION_CLOSED: -12,
  OT_OUTPUT_BUSY: -13,
  OT_STALE_OUTPUT: -14,
  OT_OUTPUT_FAILED: -15,
  OT_OBJECT_LIMIT: -16,
  OT_RENDERER_ATTACHED: -17,
  OT_RENDERER_NOT_ATTACHED: -18,
  OT_INVALID_PHASE: -19,
  OT_CONTROL_PACKET_LIMIT: -20,
  OT_LEASE_LIMIT: -21,
  OT_LEASE_BYTES_LIMIT: -22,
  OT_STALE_LEASE: -23,
  OT_UNSUPPORTED_RESOURCE: -24,
  OT_STALE_FRAME: -25,
  OT_LAYOUT_LIMIT: -26,
  OT_FRAME_BUSY: -27,
  OT_FRAME_REQUEST_LIMIT: -28,
  OT_IMAGE_UNSUPPORTED_FORMAT: -40,
  OT_IMAGE_UNSUPPORTED_COLOR_SPACE: -41,
  OT_IMAGE_MALFORMED_DATA: -42,
  OT_IMAGE_DIMENSION_LIMIT: -43,
  OT_IMAGE_MEMORY_LIMIT: -44,
  OT_IMAGE_OUTPUT_TOO_SMALL: -45,
  OT_IMAGE_UNSUPPORTED_FEATURE: -46,
  OT_IMAGE_BUSY: -47,
  OT_VIDEO_FAILED: -60,
  OT_AUDIO_DECODE_FAILED: -61,
  OT_AUDIO_DEVICE_FAILED: -62,
  OT_SCENE_ROOT: 0,
  OT_SCENE_BOX: 1,
  OT_SCENE_TEXT: 2,
  OT_SCENE_SLIDER: 3,
  OT_SCENE_ARROW: 4,
  OT_SCENE_EDITOR: 5,
  OT_SCENE_CUSTOM: 6,
  OT_SCENE_TEXT_VIEW: 7,
  OT_SCENE_IMAGE: 8,
  OT_SCENE_VIDEO: 9,
  OT_SCENE_WRAP_NONE: 0,
  OT_SCENE_WRAP_CHAR: 1,
  OT_SCENE_WRAP_WORD: 2,
  OT_SCENE_ALIGN_LEFT: 0,
  OT_SCENE_ALIGN_CENTER: 1,
  OT_SCENE_ALIGN_RIGHT: 2,
  OT_STYLE_ENUM: 0,
  OT_STYLE_FLOAT: 1,
  OT_STYLE_VALUE: 2,
  OT_STYLE_BORDER: 3,
  OT_STYLE_DIMENSION: 4,
  OT_STYLE_BORDER_WIDTH: 0,
  OT_STYLE_FLAGS_NONE: 0,
  OT_STYLE_DISABLE_FLEX_SHRINK: 1,
  OT_STYLE_CONTENT: 2,
  OT_STYLE_ENUM_DIRECTION: 0,
  OT_STYLE_ENUM_FLEX_DIRECTION: 1,
  OT_STYLE_ENUM_JUSTIFY_CONTENT: 2,
  OT_STYLE_ENUM_ALIGN_CONTENT: 3,
  OT_STYLE_ENUM_ALIGN_ITEMS: 4,
  OT_STYLE_ENUM_ALIGN_SELF: 5,
  OT_STYLE_ENUM_POSITION_TYPE: 6,
  OT_STYLE_ENUM_FLEX_WRAP: 7,
  OT_STYLE_ENUM_OVERFLOW: 8,
  OT_STYLE_ENUM_DISPLAY: 9,
  OT_STYLE_ENUM_BOX_SIZING: 10,
  OT_STYLE_ENUM_LAYOUT_MODE: 11,
  OT_STYLE_FLOAT_FLEX: 0,
  OT_STYLE_FLOAT_FLEX_GROW: 1,
  OT_STYLE_FLOAT_FLEX_SHRINK: 2,
  OT_STYLE_FLOAT_ASPECT_RATIO: 3,
  OT_STYLE_VALUE_WIDTH: 0,
  OT_STYLE_VALUE_HEIGHT: 1,
  OT_STYLE_VALUE_MIN_WIDTH: 2,
  OT_STYLE_VALUE_MIN_HEIGHT: 3,
  OT_STYLE_VALUE_MAX_WIDTH: 4,
  OT_STYLE_VALUE_MAX_HEIGHT: 5,
  OT_STYLE_VALUE_FLEX_BASIS: 6,
  OT_STYLE_VALUE_MARGIN: 7,
  OT_STYLE_VALUE_PADDING: 8,
  OT_STYLE_VALUE_POSITION: 9,
  OT_STYLE_VALUE_GAP: 10,
  OT_DIMENSION_WIDTH: 0,
  OT_DIMENSION_HEIGHT: 1,
  OT_UNIT_UNDEFINED: 0,
  OT_UNIT_POINT: 1,
  OT_UNIT_PERCENT: 2,
  OT_UNIT_AUTO: 3,
  OT_EDGE_NONE: 0,
  OT_EDGE_LEFT: 0,
  OT_EDGE_TOP: 1,
  OT_EDGE_RIGHT: 2,
  OT_EDGE_BOTTOM: 3,
  OT_EDGE_START: 4,
  OT_EDGE_END: 5,
  OT_EDGE_HORIZONTAL: 6,
  OT_EDGE_VERTICAL: 7,
  OT_EDGE_ALL: 8,
  OT_GUTTER_COLUMN: 0,
  OT_GUTTER_ROW: 1,
  OT_GUTTER_ALL: 2,
  OT_DIRECTION_INHERIT: 0,
  OT_DIRECTION_LTR: 1,
  OT_DIRECTION_RTL: 2,
  OT_FLEX_DIRECTION_COLUMN: 0,
  OT_FLEX_DIRECTION_COLUMN_REVERSE: 1,
  OT_FLEX_DIRECTION_ROW: 2,
  OT_FLEX_DIRECTION_ROW_REVERSE: 3,
  OT_JUSTIFY_FLEX_START: 0,
  OT_JUSTIFY_CENTER: 1,
  OT_JUSTIFY_FLEX_END: 2,
  OT_JUSTIFY_SPACE_BETWEEN: 3,
  OT_JUSTIFY_SPACE_AROUND: 4,
  OT_JUSTIFY_SPACE_EVENLY: 5,
  OT_ALIGN_AUTO: 0,
  OT_ALIGN_FLEX_START: 1,
  OT_ALIGN_CENTER: 2,
  OT_ALIGN_FLEX_END: 3,
  OT_ALIGN_STRETCH: 4,
  OT_ALIGN_BASELINE: 5,
  OT_ALIGN_SPACE_BETWEEN: 6,
  OT_ALIGN_SPACE_AROUND: 7,
  OT_ALIGN_SPACE_EVENLY: 8,
  OT_POSITION_STATIC: 0,
  OT_POSITION_RELATIVE: 1,
  OT_POSITION_ABSOLUTE: 2,
  OT_FLEX_WRAP_NONE: 0,
  OT_FLEX_WRAP_WRAP: 1,
  OT_FLEX_WRAP_REVERSE: 2,
  OT_OVERFLOW_VISIBLE: 0,
  OT_OVERFLOW_HIDDEN: 1,
  OT_OVERFLOW_SCROLL: 2,
  OT_DISPLAY_FLEX: 0,
  OT_DISPLAY_NONE: 1,
  OT_BOX_SIZING_BORDER_BOX: 0,
  OT_BOX_SIZING_CONTENT_BOX: 1,
  OT_LAYOUT_MODE_FLEX: 0,
  OT_LAYOUT_MODE_LIST: 1,
  OT_DISPLAY_CONTENTS: 2,
  OT_YOGA_ERRATA_NONE: 0,
  OT_YOGA_ERRATA_STRETCH_FLEX_BASIS: 1,
  OT_YOGA_ERRATA_ABSOLUTE_POSITION_WITHOUT_INSETS_EXCLUDES_PADDING: 2,
  OT_YOGA_ERRATA_ABSOLUTE_PERCENT_AGAINST_INNER_SIZE: 4,
  OT_YOGA_ERRATA_ALL: 2147483647,
  OT_YOGA_ERRATA_CLASSIC: 2147483646,
  OT_YOGA_EXPERIMENTAL_FEATURE_WEB_FLEX_BASIS: 0,
  OT_YOGA_LOG_LEVEL_ERROR: 0,
  OT_YOGA_LOG_LEVEL_WARN: 1,
  OT_YOGA_LOG_LEVEL_INFO: 2,
  OT_YOGA_LOG_LEVEL_DEBUG: 3,
  OT_YOGA_LOG_LEVEL_VERBOSE: 4,
  OT_YOGA_LOG_LEVEL_FATAL: 5,
  OT_YOGA_NODE_TYPE_DEFAULT: 0,
  OT_YOGA_NODE_TYPE_TEXT: 1,
  OT_STYLE_ENUM_DIRECTION_MAX: 2,
  OT_STYLE_ENUM_FLEX_DIRECTION_MAX: 3,
  OT_STYLE_ENUM_JUSTIFY_CONTENT_MAX: 5,
  OT_STYLE_ENUM_ALIGN_CONTENT_MAX: 8,
  OT_STYLE_ENUM_ALIGN_ITEMS_MAX: 8,
  OT_STYLE_ENUM_ALIGN_SELF_MAX: 8,
  OT_STYLE_ENUM_POSITION_TYPE_MAX: 2,
  OT_STYLE_ENUM_FLEX_WRAP_MAX: 2,
  OT_STYLE_ENUM_OVERFLOW_MAX: 2,
  OT_STYLE_ENUM_DISPLAY_MAX: 1,
  OT_STYLE_ENUM_BOX_SIZING_MAX: 1,
  OT_STYLE_ENUM_LAYOUT_MODE_MAX: 1,
  OT_MEASURE_UNDEFINED: 0,
  OT_MEASURE_EXACTLY: 1,
  OT_MEASURE_AT_MOST: 2,
  OT_LAYOUT_PUBLIC: 0,
  OT_LAYOUT_YOGA: 1,
  OT_LAYOUT_PAINT: 2,
  OT_LAYOUT_CONTENT: 3,
  OT_BORDER_NONE: 0,
  OT_BORDER_LEFT: 1,
  OT_BORDER_BOTTOM: 2,
  OT_BORDER_RIGHT: 4,
  OT_BORDER_TOP: 8,
  OT_BORDER_ALL: 15,
  OT_BORDER_SINGLE: 0,
  OT_BORDER_DOUBLE: 1,
  OT_BORDER_ROUNDED: 2,
  OT_BORDER_HEAVY: 3,
  OT_COLOR_RGB: 0,
  OT_COLOR_INDEXED: 1,
  OT_COLOR_DEFAULT: 2,
  OT_COLOR_CHANNEL_MASK: 255,
  OT_COLOR_META_SHIFT: 8,
  OT_COLOR_ANSI_0: 0,
  OT_COLOR_ANSI_1: 8388608,
  OT_COLOR_ANSI_2: 32768,
  OT_COLOR_ANSI_3: 8421376,
  OT_COLOR_ANSI_4: 128,
  OT_COLOR_ANSI_5: 8388736,
  OT_COLOR_ANSI_6: 32896,
  OT_COLOR_ANSI_7: 12632256,
  OT_COLOR_ANSI_8: 8421504,
  OT_COLOR_ANSI_9: 16711680,
  OT_COLOR_ANSI_10: 65280,
  OT_COLOR_ANSI_11: 16776960,
  OT_COLOR_ANSI_12: 255,
  OT_COLOR_ANSI_13: 16711935,
  OT_COLOR_ANSI_14: 65535,
  OT_COLOR_ANSI_15: 16777215,
  OT_COLOR_CUBE_BASE: 55,
  OT_COLOR_CUBE_STEP: 40,
  OT_COLOR_GRAY_BASE: 8,
  OT_COLOR_GRAY_STEP: 10,
  OT_ATTR_BOLD: 1,
  OT_ATTR_DIM: 2,
  OT_ATTR_ITALIC: 4,
  OT_ATTR_UNDERLINE: 8,
  OT_ATTR_BLINK: 16,
  OT_ATTR_INVERSE: 32,
  OT_ATTR_HIDDEN: 64,
  OT_ATTR_STRIKETHROUGH: 128,
  OT_ATTR_BASE_MASK: 255,
  OT_ATTR_LINK_SHIFT: 8,
  OT_ATTR_LINK_MASK: 16777215,
  OT_SCENE_TEXT_SELECTION_RESET: 0,
  OT_SCENE_TEXT_SELECTION_SET: 1,
  OT_SCENE_TEXT_SELECTION_UPDATE: 2,
  OT_SCENE_TEXT_SELECTION_COLORS: 3,
  OT_SCENE_TEXT_SELECTION_CELL: 0,
  OT_SCENE_TEXT_SELECTION_WORD: 1,
  OT_SCENE_TEXT_SELECTION_LINE: 2,
  OT_SCENE_TEXT_SELECTION_BACKGROUND: 1,
  OT_SCENE_TEXT_SELECTION_FOREGROUND: 2,
  OT_SCENE_TEXT_FOREGROUND: 1,
  OT_SCENE_TEXT_BACKGROUND: 2,
  OT_SCENE_TEXT_LINK: 4,
  OT_SCENE_MUTATIONS_MAX: 4096,
  OT_SCENE_FULL_PATH_FORCED: 1,
  OT_SCENE_FULL_PATH_SCREEN: 2,
  OT_SCENE_FULL_PATH_IMAGES: 4,
  OT_SCENE_FULL_PATH_TAINTED: 8,
  OT_SCENE_FULL_PATH_UNRETAINED: 16,
  OT_SCENE_FULL_PATH_OPTIONS: 32,
  OT_SCENE_FULL_PATH_NON_LOCAL: 64,
  OT_CURSOR_STYLE_BLOCK: 0,
  OT_CURSOR_STYLE_LINE: 1,
  OT_CURSOR_STYLE_UNDERLINE: 2,
  OT_CURSOR_STYLE_DEFAULT: 3,
  OT_SCENE_HOOK_UPDATE: 1,
  OT_SCENE_HOOK_RESIZE: 2,
  OT_SCENE_HOOK_LAYOUT_CHANGED: 4,
  OT_SCENE_HOOK_RENDER_BEFORE: 8,
  OT_SCENE_HOOK_RENDER_AFTER: 16,
  OT_SCENE_HOOK_RENDER_SELF: 32,
  OT_SCENE_HOOK_IDLE_UPDATE: 64,
  OT_SCENE_HOOK_SCROLL: 128,
  OT_SCENE_FRAME_DONE: 0,
  OT_SCENE_FRAME_UPDATE: 1,
  OT_SCENE_FRAME_RESIZE: 2,
  OT_SCENE_FRAME_LAYOUT_CHANGED: 3,
  OT_SCENE_FRAME_RECORD: 4,
  OT_SCENE_FRAME_SCROLL: 5,
  OT_SCENE_GEOMETRY_PAINT: 1,
  OT_SCENE_GEOMETRY_PUBLIC: 2,
  OT_SCENE_PROPERTY_Z_INDEX: 1,
  OT_SCENE_PROPERTY_OPACITY: 2,
  OT_SCENE_PROPERTY_TRANSLATE_X: 4,
  OT_SCENE_PROPERTY_TRANSLATE_Y: 8,
  OT_SCENE_PROPERTY_BORDER: 16,
  OT_SCENE_PROPERTY_SHOULD_FILL: 32,
  OT_SCENE_PROPERTY_BACKGROUND: 64,
  OT_SCENE_PROPERTY_BORDER_COLOR: 128,
  OT_SCENE_PROPERTY_BORDER_STYLE: 256,
  OT_SCENE_PROPERTY_FOCUSABLE: 512,
  OT_SCENE_PROPERTY_FOCUSED_BORDER_COLOR: 1024,
  OT_SCENE_PROPERTY_STYLE: 2048,
  OT_SCENE_PROPERTY_RESET_BORDER_CHARACTERS: 4096,
  OT_SCENE_PROPERTY_RECORD_MAX: 88,
  OT_SCENE_PROPERTY_BYTES_MAX: 360448,
  OT_SCENE_SCROLL_X: 1,
  OT_SCENE_SCROLL_Y: 2,
  OT_SCENE_SCROLL_FOLLOW_NONE: 0,
  OT_SCENE_SCROLL_FOLLOW_TOP: 1,
  OT_SCENE_SCROLL_FOLLOW_BOTTOM: 2,
  OT_SCENE_SCROLL_FOLLOW_LEFT: 3,
  OT_SCENE_SCROLL_FOLLOW_RIGHT: 4,
  OT_SCENE_SCROLL_FILL_WRAPPER: 1,
  OT_SCENE_SCROLL_FILL_VIEWPORT: 2,
  OT_SCENE_SCROLL_FILL_CONTENT: 4,
  OT_SCENE_SCROLL_BAR_AUTO: 0,
  OT_SCENE_SCROLL_BAR_ALWAYS: 1,
  OT_SCENE_SCROLL_BAR_NEVER: 2,
  OT_SCENE_SCROLL_BAR_INSET: 0,
  OT_SCENE_SCROLL_BAR_OVERLAY: 1,
  OT_SCENE_SCROLL_RELATIVE_X: 1,
  OT_SCENE_SCROLL_RELATIVE_Y: 2,
  OT_SCENE_SCROLL_REAPPLY: 4,
  OT_SCENE_SCROLL_REQUEST_INTO_VIEW: 0,
  OT_SCENE_SCROLL_REQUEST_ANCHOR: 1,
  OT_SCENE_SCROLL_REQUEST_LAYOUT: 2,
  OT_SCENE_SCROLL_ALIGN_NEAREST: 0,
  OT_SCENE_SCROLL_ALIGN_START: 1,
  OT_SCENE_SCROLL_ALIGN_END: 2,
  OT_SCENE_SCROLL_PADDING_MAX: 65535,
  OT_SCENE_SCROLL_CHANGED_OFFSET_X: 1,
  OT_SCENE_SCROLL_CHANGED_OFFSET_Y: 2,
  OT_SCENE_SCROLL_CHANGED_CONTENT: 4,
  OT_SCENE_SCROLL_CHANGED_VIEWPORT: 8,
  OT_SCENE_SCROLL_CHANGED_LAYOUT: 16,
  OT_SCENE_DEBUG_FULL_FRAME: 1,
  OT_SCENE_DEBUG_VERIFY: 2,
  OT_SESSION_OPEN: 0,
  OT_SESSION_CLOSING: 1,
  OT_SESSION_CLOSED_STATE: 2,
  OT_SESSION_FAILED: 3,
  OT_SESSION_CANCELLED_STATE: 4,
  OT_SESSION_REMOTE_AUTO: 0,
  OT_SESSION_REMOTE_LOCAL: 1,
  OT_SESSION_REMOTE_REMOTE: 2,
  OT_SESSION_ENV_ENTRIES_MAX: 256,
  OT_SESSION_ENV_BYTES_MAX: 65536,
  OT_RENDER_PRESENTED: 0,
  OT_RENDER_PENDING: 1,
  OT_RENDER_SKIPPED: 2,
  OT_RENDER_FAILED: 3,
  OT_SPLIT_SNAPSHOTS_MAX: 64,
  OT_SESSION_BUFFER_CURRENT: 0,
  OT_SESSION_BUFFER_NEXT: 1,
  OT_WIDTH_METHOD_WCWIDTH: 0,
  OT_WIDTH_METHOD_UNICODE: 1,
  OT_WIDTH_METHOD_NO_ZWJ: 2,
  OT_WIDTH_METHOD_UNICODE_WIDE: 3,
  OT_BUFFER_RESPECT_ALPHA: 1,
  OT_EMBEDDED_TERMINAL_CURSOR_BAR: 0,
  OT_EMBEDDED_TERMINAL_CURSOR_BLOCK: 1,
  OT_EMBEDDED_TERMINAL_CURSOR_UNDERLINE: 2,
  OT_EMBEDDED_TERMINAL_CURSOR_BLOCK_HOLLOW: 3,
  OT_EMBEDDED_TERMINAL_MOD_SHIFT: 1,
  OT_EMBEDDED_TERMINAL_MOD_CTRL: 2,
  OT_EMBEDDED_TERMINAL_MOD_ALT: 4,
  OT_EMBEDDED_TERMINAL_MOD_SUPER: 8,
  OT_EMBEDDED_TERMINAL_MOD_CAPS_LOCK: 16,
  OT_EMBEDDED_TERMINAL_MOD_NUM_LOCK: 32,
  OT_EMBEDDED_TERMINAL_KEY_RELEASE: 0,
  OT_EMBEDDED_TERMINAL_KEY_PRESS: 1,
  OT_EMBEDDED_TERMINAL_KEY_REPEAT: 2,
  OT_EMBEDDED_TERMINAL_MOUSE_PRESS: 0,
  OT_EMBEDDED_TERMINAL_MOUSE_RELEASE: 1,
  OT_EMBEDDED_TERMINAL_MOUSE_MOTION: 2,
  OT_EMBEDDED_TERMINAL_BUTTON_NONE: -1,
  OT_EMBEDDED_TERMINAL_BUTTON_UNKNOWN: 0,
  OT_EMBEDDED_TERMINAL_BUTTON_LEFT: 1,
  OT_EMBEDDED_TERMINAL_BUTTON_RIGHT: 2,
  OT_EMBEDDED_TERMINAL_BUTTON_MIDDLE: 3,
  OT_EMBEDDED_TERMINAL_BUTTON_FOUR: 4,
  OT_EMBEDDED_TERMINAL_BUTTON_FIVE: 5,
  OT_EMBEDDED_TERMINAL_BUTTON_SIX: 6,
  OT_EMBEDDED_TERMINAL_BUTTON_SEVEN: 7,
  OT_EMBEDDED_TERMINAL_INPUT_BYTES_MAX: 1048576,
  OT_EMBEDDED_TERMINAL_DEFAULT_COLOR: 16777216,
  OT_EMBEDDED_TERMINAL_INVALIDATE: 0,
  OT_EMBEDDED_TERMINAL_SCROLL: 1,
  OT_EMBEDDED_TERMINAL_CLEAR_SELECTION: 2,
  OT_EMBEDDED_TERMINAL_SET_TRANSPARENT_BACKGROUND: 3,
  OT_EMBEDDED_TERMINAL_RESPONSE_BYTES_MAX: 1048576,
  OT_EDIT_BUFFER_FOLLOW_SESSION_WIDTH: 1,
  OT_EDIT_CURSOR_CHANGED: 1,
  OT_EDIT_CONTENT_CHANGED: 2,
  OT_EDIT_HISTORY_CURSOR_CHANGED: 4,
  OT_MOUSE_POINTER_AUTO: 0,
  OT_MOUSE_POINTER_DEFAULT: 1,
  OT_MOUSE_POINTER_NONE: 2,
  OT_MOUSE_POINTER_CONTEXT_MENU: 3,
  OT_MOUSE_POINTER_HELP: 4,
  OT_MOUSE_POINTER_POINTER: 5,
  OT_MOUSE_POINTER_PROGRESS: 6,
  OT_MOUSE_POINTER_WAIT: 7,
  OT_MOUSE_POINTER_CELL: 8,
  OT_MOUSE_POINTER_CROSSHAIR: 9,
  OT_MOUSE_POINTER_TEXT: 10,
  OT_MOUSE_POINTER_VERTICAL_TEXT: 11,
  OT_MOUSE_POINTER_ALIAS: 12,
  OT_MOUSE_POINTER_COPY: 13,
  OT_MOUSE_POINTER_MOVE: 14,
  OT_MOUSE_POINTER_NO_DROP: 15,
  OT_MOUSE_POINTER_NOT_ALLOWED: 16,
  OT_MOUSE_POINTER_GRAB: 17,
  OT_MOUSE_POINTER_GRABBING: 18,
  OT_MOUSE_POINTER_ALL_SCROLL: 19,
  OT_MOUSE_POINTER_COL_RESIZE: 20,
  OT_MOUSE_POINTER_ROW_RESIZE: 21,
  OT_MOUSE_POINTER_N_RESIZE: 22,
  OT_MOUSE_POINTER_E_RESIZE: 23,
  OT_MOUSE_POINTER_S_RESIZE: 24,
  OT_MOUSE_POINTER_W_RESIZE: 25,
  OT_MOUSE_POINTER_NE_RESIZE: 26,
  OT_MOUSE_POINTER_NW_RESIZE: 27,
  OT_MOUSE_POINTER_SE_RESIZE: 28,
  OT_MOUSE_POINTER_SW_RESIZE: 29,
  OT_MOUSE_POINTER_EW_RESIZE: 30,
  OT_MOUSE_POINTER_NS_RESIZE: 31,
  OT_MOUSE_POINTER_NESW_RESIZE: 32,
  OT_MOUSE_POINTER_NWSE_RESIZE: 33,
  OT_MOUSE_POINTER_ZOOM_IN: 34,
  OT_MOUSE_POINTER_ZOOM_OUT: 35,
  OT_MOUSE_POINTER_MAX: 35,
  OT_MOUSE_POINTER_UNCHANGED: 4294967295,
  OT_EDIT_DELETE_FORWARD: 0,
  OT_EDIT_BACKSPACE: 1,
  OT_EDIT_NEW_LINE: 2,
  OT_EDIT_DELETE_LINE: 3,
  OT_EDIT_MOVE_LEFT: 4,
  OT_EDIT_MOVE_RIGHT: 5,
  OT_EDIT_MOVE_UP: 6,
  OT_EDIT_MOVE_DOWN: 7,
  OT_EDIT_GOTO_LINE: 8,
  OT_EDIT_CURSOR_OFFSET: 9,
  OT_EDIT_CLEAR: 10,
  OT_EDIT_CLEAR_HISTORY: 11,
  OT_EDIT_DEBUG_ROPE: 12,
  OT_EDIT_CURSOR_OFFSET_ATOMIC: 13,
  OT_EDIT_KEEP_OUTSIDE: 14,
  OT_EDIT_ATOMIC: 1,
  OT_EDIT_POSITION_CURSOR: 0,
  OT_EDIT_POSITION_NEXT_WORD: 1,
  OT_EDIT_POSITION_PREV_WORD: 2,
  OT_EDIT_POSITION_EOL: 3,
  OT_EDIT_POSITION_OFFSET: 4,
  OT_EDIT_POSITION_COORDS: 5,
  OT_EDIT_POSITION_LINE_START: 6,
  OT_EDIT_POSITION_END: 7,
  OT_EDIT_POSITION_PREV_CHAR: 8,
  OT_EDIT_BYTE_TO_CELL: 0,
  OT_EDIT_CELL_TO_BYTE: 1,
  OT_EDIT_UTF16_TO_CELL: 2,
  OT_EDIT_CELL_TO_UTF16: 3,
  OT_EDITOR_STYLE_FOREGROUND: 1,
  OT_EDITOR_STYLE_BACKGROUND: 2,
  OT_EDITOR_STYLE_ATTRIBUTES: 4,
  OT_EDITOR_STYLE_ATTRIBUTE_MASK: 8,
  OT_EDIT_HIGHLIGHT_ADD_LINE: 0,
  OT_EDIT_HIGHLIGHT_ADD_RANGE: 1,
  OT_EDIT_HIGHLIGHT_REMOVE_REF: 2,
  OT_EDIT_HIGHLIGHT_CLEAR_LINE: 3,
  OT_EDIT_HIGHLIGHT_CLEAR_ALL: 4,
  OT_STYLE_RUN_FLAG: 2147483648,
  OT_GROUP_SET_NAME_COUNT_MAX: 16,
  OT_GROUP_SET_NAME_BYTE_COUNT_MAX: 64,
  OT_EDIT_MARK_ADD: 0,
  OT_EDIT_MARK_REMOVE: 1,
  OT_EDIT_MARK_CLEAR: 2,
  OT_EDIT_MARK_ATOMIC: 1,
  OT_EDIT_MARK_STYLE_VALUE: 2,
  OT_EDIT_MARK_ANY_KIND: 4294967295,
  OT_MD_CONCEAL: 1,
  OT_MD_HYPERLINKS: 2,
  OT_MD_MATH: 4,
  OT_MD_HOOK: 8,
  OT_MD_HOOK_FILTER_BYTE_COUNT_MAX: 256,
  OT_MD_PARAGRAPH: 0,
  OT_MD_HEADING: 1,
  OT_MD_CODE: 2,
  OT_MD_HTML: 3,
  OT_MD_RULE: 4,
  OT_MD_TABLE: 5,
  OT_MD_TABLE_ROW: 6,
  OT_MD_TABLE_CELL: 7,
  OT_MD_QUOTE: 8,
  OT_MD_LIST: 9,
  OT_MD_ITEM: 10,
  OT_MD_BLOCK_CLOSED: 1,
  OT_MD_BLOCK_SETEXT: 2,
  OT_MD_BLOCK_ORDERED: 4,
  OT_MD_BLOCK_TIGHT: 8,
  OT_MD_BLOCK_TASK: 16,
  OT_MD_BLOCK_CHECKED: 32,
  OT_MD_BLOCK_BLANK_AFTER: 64,
  OT_MD_BLOCK_FENCED: 128,
  OT_MD_BLOCK_HOOKED: 256,
  OT_MD_BLOCK_MATH: 512,
  OT_MD_BLOCK_HEADER: 1024,
  OT_MD_BLOCK_OPEN: 2048,
  OT_MD_BLOCK_ALIGN_LEFT: 4096,
  OT_MD_BLOCK_ALIGN_RIGHT: 8192,
  OT_MD_SPAN_CODE: 1,
  OT_MD_SPAN_MATH: 2,
  OT_EDITOR_MOVE_UP: 0,
  OT_EDITOR_MOVE_DOWN: 1,
  OT_EDITOR_GOTO_LINE_END: 2,
  OT_EDITOR_DELETE_SELECTION: 3,
  OT_EDITOR_CURSOR_OFFSET: 4,
  OT_EDITOR_WRAP_MODE: 5,
  OT_EDITOR_TAB_INDICATOR: 6,
  OT_EDITOR_SELECT_SET: 0,
  OT_EDITOR_SELECT_UPDATE: 1,
  OT_EDITOR_SELECT_RESET: 2,
  OT_EDITOR_SELECT_LOCAL: 3,
  OT_EDITOR_SELECT_LOCAL_UPDATE: 4,
  OT_EDITOR_SELECT_LOCAL_RESET: 5,
  OT_EDITOR_SELECT_CELL: 6,
  OT_EDITOR_SELECT_OCCUPANCY: 7,
  OT_EDITOR_SELECT_INCLUSIVE: 8,
  OT_EDITOR_SELECT_COLORS: 9,
  OT_SELECT_DOCUMENT_SET: 0,
  OT_SELECT_DOCUMENT_UPDATE: 1,
  OT_SELECT_DOCUMENT_RESET: 2,
  OT_SELECT_VIEWPORT_SET: 3,
  OT_SELECT_VIEWPORT_UPDATE: 4,
  OT_SELECT_VIEWPORT_RESET: 5,
  OT_SELECTION_CELL: 0,
  OT_SELECTION_WORD: 1,
  OT_SELECTION_LINE: 2,
  OT_SELECTION_OCCUPANCY_CELL: 0,
  OT_SELECTION_OCCUPANCY_BOUNDARY: 1,
  OT_EDITOR_POSITION_CURSOR: 0,
  OT_EDITOR_POSITION_NEXT_WORD: 1,
  OT_EDITOR_POSITION_PREV_WORD: 2,
  OT_EDITOR_POSITION_EOL: 3,
  OT_EDITOR_POSITION_VISUAL_SOL: 4,
  OT_EDITOR_POSITION_VISUAL_EOL: 5,
  OT_IMAGE_FIT: 0,
  OT_IMAGE_COVER: 1,
  OT_IMAGE_FILL: 2,
  OT_IMAGE_PROTOCOL_AUTO: 0,
  OT_IMAGE_PROTOCOL_KITTY: 1,
  OT_IMAGE_PROTOCOL_SIXEL: 2,
  OT_IMAGE_PROTOCOL_BLOCKS: 3,
  OT_IMAGE_DRAW_SOURCE_WIDTH: 1,
  OT_IMAGE_DRAW_SOURCE_HEIGHT: 2,
  OT_IMAGE_ENCODED_BYTES_MAX: 67108864,
  OT_IMAGE_FORMAT_UNKNOWN: 0,
  OT_IMAGE_FORMAT_PNG: 1,
  OT_IMAGE_FORMAT_RGBA: 2,
  OT_IMAGE_FORMAT_JPEG: 3,
  OT_IMAGE_FORMAT_WEBP: 4,
  OT_IMAGE_FORMAT_GIF: 5,
  OT_IMAGE_ASSUMED_SRGB: 0,
  OT_IMAGE_EXPLICIT_SRGB: 1,
  OT_IMAGE_RGBA8: 0,
  OT_IMAGE_BGRA8: 1,
  OT_IMAGE_ALPHA_STRAIGHT: 0,
  OT_IMAGE_ALPHA_OPAQUE: 1,
  OT_IMAGE_FILTER_DEFAULT: 0,
  OT_IMAGE_FILTER_AREA: 1,
  OT_IMAGE_FILTER_TRIANGLE: 2,
  OT_IMAGE_FILTER_CUBIC_BSPLINE: 3,
  OT_IMAGE_FILTER_CATMULL_ROM: 4,
  OT_IMAGE_FILTER_MITCHELL: 5,
  OT_IMAGE_FILTER_NEAREST: 6,
  OT_IMAGE_ROTATE_90: 0,
  OT_IMAGE_ROTATE_180: 1,
  OT_IMAGE_ROTATE_270: 2,
  OT_IMAGE_FLIP: 3,
  OT_IMAGE_FLOP: 4,
  OT_IMAGE_BLEND_SOURCE_OVER: 0,
  OT_IMAGE_BLEND_SOURCE: 1,
  OT_IMAGE_BLEND_DESTINATION_OVER: 2,
  OT_VIDEO_OPEN_NO_AUDIO: 1,
  OT_VIDEO_PLAYING: 1,
  OT_VIDEO_ENDED: 2,
  OT_VIDEO_BUFFERING: 4,
  OT_VIDEO_AUDIO: 8,
  OT_VIDEO_HAS_FRAME: 16,
  OT_VIDEO_ERROR: 32,
  OT_VIDEO_DECODER_ABI_VERSION: 1,
  OT_AUDIO_START_NO_DEVICE: 1,
  OT_TEXT_VIEW_WRAP_WIDTH: 0,
  OT_TEXT_VIEW_WRAP_MODE: 1,
  OT_TEXT_VIEW_FIRST_LINE_OFFSET: 2,
  OT_TEXT_VIEW_TAB_INDICATOR: 3,
  OT_TEXT_VIEW_TRUNCATE: 4,
  OT_TEXT_VIEW_TEXT_ALIGN: 5,
  OT_TEXT_REPLACEMENT_COUNT_MAX: 256,
  OT_TEXT_REPLACEMENT_CHUNKS_MAX: 4096,
  OT_TEXT_REPLACEMENT_BYTES_MAX: 4194304,
  OT_TEXT_REPLACEMENT_URL_BYTES_MAX: 1048576,
  OT_BUFFER_TEXT_BYTES_MAX: 65536,
  OT_BUFFER_DRAW_CLEAR: 0,
  OT_BUFFER_DRAW_FILL: 1,
  OT_BUFFER_DRAW_TEXT: 2,
  OT_BUFFER_DRAW_CELL: 3,
  OT_BUFFER_DRAW_CELL_BLEND: 4,
  OT_BUFFER_DRAW_CHAR: 5,
  OT_BUFFER_DRAW_BOX: 6,
  OT_BUFFER_DRAW_COMPOSE: 7,
  OT_BUFFER_DRAW_RESPECT_ALPHA: 8,
  OT_BUFFER_DRAW_HAS_BACKGROUND: 1,
  OT_BUFFER_DRAW_HAS_SOURCE_WIDTH: 2,
  OT_BUFFER_DRAW_HAS_SOURCE_HEIGHT: 4,
  OT_BUFFER_DRAW_FIT_ELLIPSIS: 16,
  OT_BUFFER_STACK_DEPTH_MAX: 256,
  OT_BUFFER_STACK_GET_OPACITY: 0,
  OT_BUFFER_STACK_PUSH_SCISSOR: 1,
  OT_BUFFER_STACK_POP_SCISSOR: 2,
  OT_BUFFER_STACK_CLEAR_SCISSORS: 3,
  OT_BUFFER_STACK_PUSH_OPACITY: 4,
  OT_BUFFER_STACK_POP_OPACITY: 5,
  OT_BUFFER_STACK_CLEAR_OPACITY: 6,
  OT_BUFFER_GRID_INNER: 1,
  OT_BUFFER_GRID_OUTER: 2,
  OT_CELL_CHAR_KIND_MASK: 3221225472,
  OT_CELL_CHAR_IMAGE: 1073741824,
  OT_CELL_CHAR_GRAPHEME: 2147483648,
  OT_CELL_CHAR_CONTINUATION: 3221225472,
  OT_SESSION_CONTROL_PACKET_BYTES: 4096,
  OT_TERMINAL_ALTERNATE_SCREEN: 1,
  OT_TERMINAL_MOUSE: 2,
  OT_TERMINAL_MOUSE_MOVEMENT: 4,
  OT_TERMINAL_CLEAR_ON_CLOSE: 8,
  OT_TERMINAL_REPLY_SENTINEL: 16,
  OT_TERMINAL_SYNC_ALWAYS: 32,
  OT_TERMINAL_SYNC_NEVER: 64,
  OT_TERMINAL_HOST_MULTIPLEXER: 128,
  OT_KITTY_KEYBOARD_DISAMBIGUATE: 1,
  OT_KITTY_KEYBOARD_EVENT_TYPES: 2,
  OT_KITTY_KEYBOARD_ALTERNATE_KEYS: 4,
  OT_KITTY_KEYBOARD_ALL_KEYS_AS_ESCAPES: 8,
  OT_KITTY_KEYBOARD_REPORT_TEXT: 16,
  OT_KITTY_KEYBOARD_ALL: 31,
  OT_CONTROL_CAPABILITY_RESPONSE: 1,
  OT_CONTROL_TITLE: 2,
  OT_CONTROL_MOUSE: 3,
  OT_CONTROL_KITTY_KEYBOARD_FLAGS: 4,
  OT_CONTROL_RESTORE_MODES: 5,
  OT_CONTROL_QUERY_PIXEL_RESOLUTION: 6,
  OT_CONTROL_QUERY_THEME_COLORS: 7,
  OT_CONTROL_CURSOR: 8,
  OT_CONTROL_RESET_BACKGROUND: 9,
  OT_CONTROL_PALETTE_QUERY: 10,
  OT_CONTROL_PROGRAM_STATUS: 11,
  OT_CONTROL_END_REPLY_SENTINEL: 12,
  OT_CONTROL_PROGRAM_RESUME: 13,
  OT_CURSOR_POSITION: 1,
  OT_CURSOR_STYLE: 2,
  OT_CURSOR_BLINKING: 4,
  OT_CURSOR_COLOR: 8,
  OT_CURSOR_MOUSE_POINTER: 16,
  OT_PROGRAM_STATE_IDLE: 1,
  OT_PROGRAM_STATE_WORKING: 2,
  OT_PROGRAM_STATE_DONE: 3,
  OT_PROGRAM_STATE_BLOCKED: 4,
  OT_PROGRAM_STATE_ERROR: 5,
  OT_PROGRAM_STATE_CLEAR: 6,
  OT_PROGRAM_KIND_PERMISSION: 1,
  OT_PROGRAM_KIND_QUESTION: 2,
  OT_PROGRAM_KIND_AUTH: 3,
  OT_PROGRAM_STATUS_PROGRESS: 1,
  OT_PROGRAM_RESUME_CLEAR: 1,
  OT_CAP_KITTY_KEYBOARD: 1,
  OT_CAP_KITTY_GRAPHICS: 2,
  OT_CAP_RGB: 4,
  OT_CAP_ANSI256: 8,
  OT_CAP_SGR_PIXELS: 16,
  OT_CAP_COLOR_SCHEME_UPDATES: 32,
  OT_CAP_EXPLICIT_WIDTH: 64,
  OT_CAP_SCALED_TEXT: 128,
  OT_CAP_SIXEL: 256,
  OT_CAP_FOCUS_TRACKING: 512,
  OT_CAP_SYNC: 1024,
  OT_CAP_BRACKETED_PASTE: 2048,
  OT_CAP_HYPERLINKS: 4096,
  OT_CAP_OSC52: 8192,
  OT_CAP_NOTIFICATIONS: 16384,
  OT_CAP_EXPLICIT_CURSOR_POSITIONING: 32768,
  OT_CAP_REMOTE: 65536,
  OT_CAP_PROGRAM_STATUS: 131072,
  OT_TERMINAL_UNINITIALIZED: 0,
  OT_TERMINAL_SETTING_UP: 1,
  OT_TERMINAL_ACTIVE: 2,
  OT_TERMINAL_SUSPENDING: 3,
  OT_TERMINAL_SUSPENDED: 4,
  OT_TERMINAL_RESUMING: 5,
  OT_TERMINAL_CLOSING: 6,
  OT_TERMINAL_RESTORED: 7,
  OT_TERMINAL_FAILED: 8,
  OT_TERMINAL_CANCELLED: 9,
  OT_PUMP_IDLE: 0,
  OT_PUMP_AGAIN: 1,
  OT_PUMP_OUTPUT_PENDING: 2,
  OT_PUMP_WAIT_UNTIL: 3,
  OT_PUMP_CLOSED: 4,
  OT_STDOUT_IDLE: 0,
  OT_STDOUT_IN_FLIGHT: 1,
  OT_INPUT_KEY: 1,
  OT_INPUT_MOUSE: 2,
  OT_INPUT_PASTE: 3,
  OT_INPUT_FOCUS: 4,
  OT_INPUT_REPLY: 5,
  OT_INPUT_KEY_PRESS: 1,
  OT_INPUT_KEY_REPEAT: 2,
  OT_INPUT_KEY_RELEASE: 3,
  OT_INPUT_MOUSE_DOWN: 1,
  OT_INPUT_MOUSE_UP: 2,
  OT_INPUT_MOUSE_MOVE: 3,
  OT_INPUT_MOUSE_DRAG: 4,
  OT_INPUT_MOUSE_SCROLL: 5,
  OT_INPUT_MOUSE_BUTTON_NONE: 255,
  OT_INPUT_FOCUS_OUT: 0,
  OT_INPUT_FOCUS_IN: 1,
  OT_INPUT_MOD_SHIFT: 1,
  OT_INPUT_MOD_ALT: 2,
  OT_INPUT_MOD_CTRL: 4,
  OT_INPUT_MOD_SUPER: 8,
  OT_INPUT_MOD_HYPER: 16,
  OT_INPUT_MOD_META: 32,
  OT_INPUT_MOD_CAPS_LOCK: 64,
  OT_INPUT_MOD_NUM_LOCK: 128,
  OT_INPUT_KEY_KITTY: 1,
  OT_INPUT_KEY_TEXT_TRUNCATED: 2,
  OT_INPUT_KEY_TYPED: 4,
  OT_INPUT_PASTE_START: 1,
  OT_INPUT_PASTE_END: 2,
  OT_INPUT_REPLY_FRAGMENT: 1,
  OT_INPUT_REPLY_CURSOR_POSITION: 2,
  OT_INPUT_REPLY_CSI: 1,
  OT_INPUT_REPLY_SS3: 2,
  OT_INPUT_REPLY_OSC: 3,
  OT_INPUT_REPLY_DCS: 4,
  OT_INPUT_REPLY_APC: 5,
  OT_INPUT_KEY_ESCAPE: 27,
  OT_INPUT_KEY_ENTER: 13,
  OT_INPUT_KEY_TAB: 9,
  OT_INPUT_KEY_BACKSPACE: 127,
  OT_INPUT_KEY_INSERT: 57348,
  OT_INPUT_KEY_DELETE: 57349,
  OT_INPUT_KEY_LEFT: 57350,
  OT_INPUT_KEY_RIGHT: 57351,
  OT_INPUT_KEY_UP: 57352,
  OT_INPUT_KEY_DOWN: 57353,
  OT_INPUT_KEY_PAGE_UP: 57354,
  OT_INPUT_KEY_PAGE_DOWN: 57355,
  OT_INPUT_KEY_HOME: 57356,
  OT_INPUT_KEY_END: 57357,
  OT_INPUT_KEY_CAPS_LOCK: 57358,
  OT_INPUT_KEY_SCROLL_LOCK: 57359,
  OT_INPUT_KEY_NUM_LOCK: 57360,
  OT_INPUT_KEY_PRINT_SCREEN: 57361,
  OT_INPUT_KEY_PAUSE: 57362,
  OT_INPUT_KEY_MENU: 57363,
  OT_INPUT_KEY_F1: 57364,
  OT_INPUT_KEY_F35: 57398,
  OT_INPUT_KEY_KP_0: 57399,
  OT_INPUT_KEY_KP_9: 57408,
  OT_INPUT_KEY_KP_DECIMAL: 57409,
  OT_INPUT_KEY_KP_DIVIDE: 57410,
  OT_INPUT_KEY_KP_MULTIPLY: 57411,
  OT_INPUT_KEY_KP_SUBTRACT: 57412,
  OT_INPUT_KEY_KP_ADD: 57413,
  OT_INPUT_KEY_KP_ENTER: 57414,
  OT_INPUT_KEY_KP_EQUAL: 57415,
  OT_INPUT_KEY_KP_SEPARATOR: 57416,
  OT_INPUT_KEY_KP_LEFT: 57417,
  OT_INPUT_KEY_KP_RIGHT: 57418,
  OT_INPUT_KEY_KP_UP: 57419,
  OT_INPUT_KEY_KP_DOWN: 57420,
  OT_INPUT_KEY_KP_PAGE_UP: 57421,
  OT_INPUT_KEY_KP_PAGE_DOWN: 57422,
  OT_INPUT_KEY_KP_HOME: 57423,
  OT_INPUT_KEY_KP_END: 57424,
  OT_INPUT_KEY_KP_INSERT: 57425,
  OT_INPUT_KEY_KP_DELETE: 57426,
  OT_INPUT_KEY_KP_BEGIN: 57427,
  OT_INPUT_KEY_MEDIA_PLAY: 57428,
  OT_INPUT_KEY_MEDIA_PAUSE: 57429,
  OT_INPUT_KEY_MEDIA_PLAY_PAUSE: 57430,
  OT_INPUT_KEY_MEDIA_REVERSE: 57431,
  OT_INPUT_KEY_MEDIA_STOP: 57432,
  OT_INPUT_KEY_MEDIA_FAST_FORWARD: 57433,
  OT_INPUT_KEY_MEDIA_REWIND: 57434,
  OT_INPUT_KEY_MEDIA_TRACK_NEXT: 57435,
  OT_INPUT_KEY_MEDIA_TRACK_PREVIOUS: 57436,
  OT_INPUT_KEY_MEDIA_RECORD: 57437,
  OT_INPUT_KEY_LOWER_VOLUME: 57438,
  OT_INPUT_KEY_RAISE_VOLUME: 57439,
  OT_INPUT_KEY_MUTE_VOLUME: 57440,
  OT_INPUT_KEY_LEFT_SHIFT: 57441,
  OT_INPUT_KEY_LEFT_CONTROL: 57442,
  OT_INPUT_KEY_LEFT_ALT: 57443,
  OT_INPUT_KEY_LEFT_SUPER: 57444,
  OT_INPUT_KEY_LEFT_HYPER: 57445,
  OT_INPUT_KEY_LEFT_META: 57446,
  OT_INPUT_KEY_RIGHT_SHIFT: 57447,
  OT_INPUT_KEY_RIGHT_CONTROL: 57448,
  OT_INPUT_KEY_RIGHT_ALT: 57449,
  OT_INPUT_KEY_RIGHT_SUPER: 57450,
  OT_INPUT_KEY_RIGHT_HYPER: 57451,
  OT_INPUT_KEY_RIGHT_META: 57452,
  OT_INPUT_KEY_ISO_LEVEL3_SHIFT: 57453,
  OT_INPUT_KEY_ISO_LEVEL5_SHIFT: 57454,
  OT_INPUT_EXPECT_REPLIES: 1,
  OT_INPUT_EXPECT_KITTY_KEYBOARD: 2,
  OT_INPUT_EXPECT_CURSOR_POSITION: 4,
  OT_INPUT_EXPECT_SENTINEL: 8,
  OT_INPUT_EXPECT_ESCAPE_PREFIX: 16,
  OT_INPUT_EVENTS_MIN: 4,
  OT_INPUT_PAYLOAD_BYTES_MIN: 4384,
  OT_INPUT_TIMEOUT_NS: 20000000,
  OT_DIAGNOSTIC_MESSAGE_BYTES: 4096,
  OT_DIAGNOSTIC_TRUNCATED: 1,
  OT_DIAGNOSTIC_QUEUE_MAX: 64,
  OT_SCENE_RECORD_BYTES_MAX: 67108864,
  OT_SCENE_RECORD_PHASE_BEFORE: 0,
  OT_SCENE_RECORD_PHASE_SELF: 1,
  OT_SCENE_RECORD_PHASE_AFTER: 2,
  OT_SCENE_RECORD_SLOT: 0,
  OT_SCENE_RECORD_DRAW: 1,
  OT_SCENE_RECORD_STACK: 2,
  OT_SCENE_RECORD_GRID: 3,
  OT_SCENE_RECORD_PACKED: 4,
  OT_SCENE_RECORD_SUPERSAMPLE: 5,
  OT_SCENE_RECORD_GRAYSCALE: 6,
  OT_SCENE_RECORD_COLOR_MATRIX: 7,
  OT_SCENE_RECORD_TEXT_VIEW: 8,
  OT_SCENE_RECORD_EDITOR_VIEW: 9,
  OT_SCENE_RECORD_SCENE_BODY: 10,
  OT_SCENE_RECORD_IMAGE: 11,
  OT_SCENE_RECORD_UNICODE: 12,
  OT_SCENE_RECORD_CELLS: 13,
  OT_SCENE_RECORD_GRAYSCALE_FOREGROUND: 1,
  OT_SCENE_RECORD_GRAYSCALE_BACKGROUND: 2,
  OT_SCENE_RECORD_GRAYSCALE_SUPERSAMPLED: 4,
  OT_INPUT_RESET_KEEP_REPLY: 1,
  OT_CLIPBOARD_OPERATION_PENDING: 0,
  OT_CLIPBOARD_OPERATION_READ: 1,
  OT_CLIPBOARD_OPERATION_EMPTY: 2,
  OT_CLIPBOARD_OPERATION_WRITTEN: 3,
  OT_CLIPBOARD_OPERATION_CLEARED: 4,
  OT_CLIPBOARD_OPERATION_UNSUPPORTED: 5,
  OT_CLIPBOARD_OPERATION_CANCELLED: 6,
  OT_CLIPBOARD_OPERATION_TIMED_OUT: 7,
  OT_CLIPBOARD_OPERATION_LIMIT_EXCEEDED: 8,
  OT_CLIPBOARD_OPERATION_FAILED: 9,
  OT_CLIPBOARD_OPERATION_INVALID_HANDLE: 10,
  OT_CLIPBOARD_START_OK: 0,
  OT_CLIPBOARD_START_INVALID_SERVICE: 1,
  OT_CLIPBOARD_START_SHUTTING_DOWN: 2,
  OT_CLIPBOARD_START_LIMIT_EXCEEDED: 3,
  OT_CLIPBOARD_START_INVALID_ARGUMENT: 4,
  OT_CLIPBOARD_START_OUT_OF_MEMORY: 5,
  OT_CLIPBOARD_CANCEL_REQUESTED: 0,
  OT_CLIPBOARD_CANCEL_ALREADY_TERMINAL: 1,
  OT_CLIPBOARD_CANCEL_INVALID_HANDLE: 2,
  OT_CLIPBOARD_COPY_OK: 0,
  OT_CLIPBOARD_COPY_BUFFER_TOO_SMALL: 1,
  OT_CLIPBOARD_COPY_INVALID_HANDLE: 2,
  OT_CLIPBOARD_COPY_INVALID_STATE: 3,
  OT_CLIPBOARD_COPY_INVALID_ARGUMENT: 4,
  OT_CLIPBOARD_DESTROY_DESTROYED: 0,
  OT_CLIPBOARD_DESTROY_NOT_READY: 1,
  OT_CLIPBOARD_DESTROY_INVALID_HANDLE: 2,
  OT_CLIPBOARD_SHUTDOWN_PENDING: 0,
  OT_CLIPBOARD_SHUTDOWN_READY: 1,
  OT_CLIPBOARD_SHUTDOWN_INVALID_HANDLE: 2,
} as const
