//! macOS 键鼠捕获（CGEventTap）与注入（CGEventPost）。
//!
//! - 捕获需要「输入监控」，拦截与注入需要「辅助功能」权限。
//! - **两项权限都确认已授予之后才调用 `CGEventTapCreate`**：缺权限时调用它会让窗口服务器去问系统的
//!   权限服务，用户正在系统设置里授权（等待密码 / Touch ID）时，这会让全系统的点击和键盘卡住。
//! - 事件回调运行在专用线程的 CFRunLoop 上，必须尽快返回，否则系统会暂时停用事件监听。
//! - 控制远端时用 `CGAssociateMouseAndMouseCursorPosition(false)` 把光标固定住，事件里仍然带相对位移。

use std::collections::HashSet;
use std::ffi::c_void;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Instant;

use core_foundation::base::TCFType;
use core_foundation::boolean::CFBoolean;
use core_foundation::string::{CFString, CFStringRef};
use flow_core::keys::{KeyCode, MouseButton};

use crate::{
    CaptureHandler, CapturedEvent, INJECTED_MARK, InputCapture, InputInjector, Permission,
    PermissionState, PlatformError, Verdict, keymap,
};

type CGEventRef = *mut c_void;
type CFTypeRef = *const c_void;

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct CGPoint {
    x: f64,
    y: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct CGRect {
    origin: CGPoint,
    size: CGPoint,
}

type TapCallback = unsafe extern "C" fn(
    proxy: *const c_void,
    kind: u32,
    event: CGEventRef,
    user: *mut c_void,
) -> CGEventRef;

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventTapCreate(
        tap: u32,
        place: u32,
        options: u32,
        events: u64,
        callback: TapCallback,
        user: *mut c_void,
    ) -> *mut c_void;
    fn CGEventTapEnable(tap: *mut c_void, enable: bool);
    fn CGEventGetLocation(event: CGEventRef) -> CGPoint;
    fn CGEventGetTimestamp(event: CGEventRef) -> u64;
    fn CGEventGetFlags(event: CGEventRef) -> u64;
    fn CGEventGetIntegerValueField(event: CGEventRef, field: u32) -> i64;
    fn CGEventGetDoubleValueField(event: CGEventRef, field: u32) -> f64;
    fn CGEventSetIntegerValueField(event: CGEventRef, field: u32, value: i64);
    fn CGEventSetFlags(event: CGEventRef, flags: u64);
    fn CGEventSetType(event: CGEventRef, kind: u32);
    fn CGEventCreate(source: *mut c_void) -> CGEventRef;
    fn CGEventCreateMouseEvent(
        source: *mut c_void,
        kind: u32,
        at: CGPoint,
        button: u32,
    ) -> CGEventRef;
    fn CGEventCreateKeyboardEvent(source: *mut c_void, vk: u16, down: bool) -> CGEventRef;
    fn CGEventCreateScrollWheelEvent2(
        source: *mut c_void,
        units: u32,
        count: u32,
        wheel1: i32,
        wheel2: i32,
        wheel3: i32,
    ) -> CGEventRef;
    fn CGEventPost(tap: u32, event: CGEventRef);
    fn CGEventSourceCreate(state: i32) -> *mut c_void;
    fn CGEventSourceFlagsState(state: i32) -> u64;
    fn CGEventSourceSetLocalEventsSuppressionInterval(source: *mut c_void, seconds: f64);
    fn CGDisplayBounds(display: u32) -> CGRect;
    fn CGMainDisplayID() -> u32;
    fn CGWarpMouseCursorPosition(at: CGPoint) -> i32;
    fn CGAssociateMouseAndMouseCursorPosition(connected: u32) -> i32;
    fn CGDisplayHideCursor(display: u32) -> i32;
    fn CGDisplayShowCursor(display: u32) -> i32;
    // 私有接口：允许后台应用隐藏光标（Barrier、Deskflow 等同类软件都依赖它）。
    fn _CGSDefaultConnection() -> i32;
    fn CGSSetConnectionProperty(cid: i32, target: i32, key: CFStringRef, value: CFTypeRef) -> i32;
}

unsafe extern "C" {
    /// 系统启动以来的纳秒数；和 `CGEventGetTimestamp` 用的是同一个时钟。
    fn clock_gettime_nsec_np(clock_id: u32) -> u64;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFMachPortCreateRunLoopSource(
        alloc: *const c_void,
        port: *mut c_void,
        order: isize,
    ) -> *mut c_void;
    fn CFMachPortInvalidate(port: *mut c_void);
    fn CFRunLoopGetCurrent() -> *mut c_void;
    fn CFRunLoopAddSource(rl: *mut c_void, source: *mut c_void, mode: CFStringRef);
    fn CFRunLoopRunInMode(mode: CFStringRef, seconds: f64, return_after_source: u8) -> i32;
    fn CFRunLoopStop(rl: *mut c_void);
    fn CFRelease(cf: *const c_void);
    static kCFRunLoopCommonModes: CFStringRef;
    static kCFRunLoopDefaultMode: CFStringRef;
}

// CGEventType
const LEFT_DOWN: u32 = 1;
const LEFT_UP: u32 = 2;
const RIGHT_DOWN: u32 = 3;
const RIGHT_UP: u32 = 4;
const MOUSE_MOVED: u32 = 5;
const LEFT_DRAGGED: u32 = 6;
const RIGHT_DRAGGED: u32 = 7;
const KEY_DOWN: u32 = 10;
const KEY_UP: u32 = 11;
const FLAGS_CHANGED: u32 = 12;
const SCROLL_WHEEL: u32 = 22;
const OTHER_DOWN: u32 = 25;
const OTHER_UP: u32 = 26;
const OTHER_DRAGGED: u32 = 27;
const TAP_DISABLED_BY_TIMEOUT: u32 = 0xFFFF_FFFE;
const TAP_DISABLED_BY_USER: u32 = 0xFFFF_FFFF;

// CGEventField
const FIELD_CLICK_STATE: u32 = 1;
const FIELD_BUTTON_NUMBER: u32 = 3;
const FIELD_DELTA_X: u32 = 4;
const FIELD_DELTA_Y: u32 = 5;
const FIELD_AUTOREPEAT: u32 = 8;
const FIELD_KEYCODE: u32 = 9;
const FIELD_USER_DATA: u32 = 42;
const FIELD_SCROLL_FIXED_1: u32 = 93;
const FIELD_SCROLL_FIXED_2: u32 = 94;

const HID_TAP: u32 = 0;
const SESSION_TAP: u32 = 1;

// 修饰键标志：通用位 | 区分左右的设备位
const FLAG_SHIFT: u64 = 0x2_0000;
const FLAG_CTRL: u64 = 0x4_0000;
const FLAG_ALT: u64 = 0x8_0000;
const FLAG_CMD: u64 = 0x10_0000;
const FLAG_CAPS: u64 = 0x1_0000;
/// 真实键盘上按键位固定带的标志（小键盘、方向键 / Fn 区），注入时按键位补上。
const FLAG_NUMPAD: u64 = 0x20_0000;
const FLAG_FN: u64 = 0x80_0000;

/// 某个虚拟键码在真实键盘上固定带的小键盘 / Fn 标志。
///
/// 只按键位决定，不能从系统创建出来的事件里读：事件源会把系统当前的修饰键状态带进来，
/// 一旦里面混着 Fn（本机按着 Fn / 地球键，或上一次方向键留下的状态），普通字母就会变成
/// Fn+D（听写）、Fn+E（表情与符号）这类系统快捷键。
fn key_position_flags(vk: u16) -> u64 {
    match vk {
        // 方向键：小键盘 + Fn
        0x7B..=0x7E => FLAG_NUMPAD | FLAG_FN,
        // F1–F20
        0x7A | 0x78 | 0x63 | 0x76 | 0x60 | 0x61 | 0x62 | 0x64 | 0x65 | 0x6D | 0x67 | 0x6F
        | 0x69 | 0x6B | 0x71 | 0x6A | 0x40 | 0x4F | 0x50 | 0x5A => FLAG_FN,
        // Help / Home / Page Up / 向前删除 / End / Page Down
        0x72 | 0x73 | 0x74 | 0x75 | 0x77 | 0x79 => FLAG_FN,
        // 小键盘
        0x41 | 0x43 | 0x45 | 0x47 | 0x4B | 0x4C | 0x4E | 0x51 | 0x52..=0x59 | 0x5B | 0x5C => {
            FLAG_NUMPAD
        }
        _ => 0,
    }
}

/// 修饰键对应的 (通用标志, 设备标志)。
fn modifier_flags(code: KeyCode) -> Option<(u64, u64)> {
    Some(match code {
        KeyCode::LEFT_CTRL => (FLAG_CTRL, 0x1),
        KeyCode::RIGHT_CTRL => (FLAG_CTRL, 0x2000),
        KeyCode::LEFT_SHIFT => (FLAG_SHIFT, 0x2),
        KeyCode::RIGHT_SHIFT => (FLAG_SHIFT, 0x4),
        KeyCode::LEFT_ALT => (FLAG_ALT, 0x20),
        KeyCode::RIGHT_ALT => (FLAG_ALT, 0x40),
        KeyCode::LEFT_META => (FLAG_CMD, 0x8),
        KeyCode::RIGHT_META => (FLAG_CMD, 0x10),
        _ => return None,
    })
}

fn mask(kind: u32) -> u64 {
    1u64 << kind
}

// ---------------------------------------------------------------------------
// 捕获
// ---------------------------------------------------------------------------

struct TapState {
    handler: CaptureHandler,
    tap: *mut c_void,
    scroll: (f64, f64),
    replay: ReplayGuard,
}

/// 别的程序（例如 Exit.app）会缓冲再重放自己看到的事件。重放时时间戳还是事件的创建时刻，
/// 超过这个时间才收到的 FLOW 事件一定不是刚注入的。
const STALE_INJECTED_NS: u64 = 2_000_000_000;
const CLOCK_UPTIME_RAW: u32 = 8;

fn stale_injected(now: u64, ts: u64) -> bool {
    // 媒体键的事件时间戳是 0，不能当成几十年前的事件。
    ts != 0 && now.saturating_sub(ts) > STALE_INJECTED_NS
}

fn is_move_or_drag(kind: u32) -> bool {
    matches!(
        kind,
        MOUSE_MOVED | LEFT_DRAGGED | RIGHT_DRAGGED | OTHER_DRAGGED
    )
}

fn is_mouse_event(kind: u32) -> bool {
    is_move_or_drag(kind)
        || matches!(
            kind,
            LEFT_DOWN | LEFT_UP | RIGHT_DOWN | RIGHT_UP | OTHER_DOWN | OTHER_UP
        )
}

/// 过滤被其它程序重放的旧注入事件，并记录最近一次正常移动到的光标位置。
#[derive(Default)]
struct ReplayGuard {
    last_cursor: Option<CGPoint>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum TapAction {
    /// 丢弃重放事件；若已记录过光标位置且属于鼠标事件，先把光标拉回原位。
    Drop { warp_to: Option<CGPoint> },
    /// 正常的注入事件，直接放行给目标应用，不进入本机捕获处理器。
    PassInjected,
    /// 本机事件，继续交给捕获处理器翻译和判定。
    ProcessLocal,
}

impl ReplayGuard {
    fn inspect(
        &mut self,
        kind: u32,
        injected: bool,
        now_and_ts: impl FnOnce() -> (u64, u64),
        location: impl FnOnce() -> CGPoint,
    ) -> TapAction {
        if injected {
            let (now, ts) = now_and_ts();
            if stale_injected(now, ts) {
                let warp_to = if is_mouse_event(kind) {
                    self.last_cursor
                } else {
                    None
                };
                return TapAction::Drop { warp_to };
            }
        }
        if is_move_or_drag(kind) {
            // 记下光标最近一次正常移动到的位置，重放时拉回这里。
            self.last_cursor = Some(location());
        }
        if injected {
            TapAction::PassInjected
        } else {
            TapAction::ProcessLocal
        }
    }
}

unsafe extern "C" fn tap_callback(
    _proxy: *const c_void,
    kind: u32,
    event: CGEventRef,
    user: *mut c_void,
) -> CGEventRef {
    // SAFETY: user 是 run_tap 中创建的 TapState，在 tap 存活期间有效，且只在本线程访问。
    let state = unsafe { &mut *(user as *mut TapState) };
    if kind == TAP_DISABLED_BY_TIMEOUT || kind == TAP_DISABLED_BY_USER {
        // SAFETY: tap 指针在本线程有效。
        unsafe { CGEventTapEnable(state.tap, true) };
        return event;
    }
    // SAFETY: event 由系统传入，回调期间有效。
    let injected =
        unsafe { CGEventGetIntegerValueField(event, FIELD_USER_DATA) } == INJECTED_MARK as i64;
    match state.replay.inspect(
        kind,
        injected,
        || {
            // SAFETY: clock_gettime_nsec_np 无内存安全要求；event 在回调期间有效。
            unsafe {
                (
                    clock_gettime_nsec_np(CLOCK_UPTIME_RAW),
                    CGEventGetTimestamp(event),
                )
            }
        },
        || {
            // SAFETY: event 在回调期间有效。
            unsafe { CGEventGetLocation(event) }
        },
    ) {
        TapAction::Drop { warp_to } => {
            if let Some(at) = warp_to {
                // SAFETY: 重放的鼠标事件已经让光标跳到了旧位置，先拉回再丢弃，避免抽搐。
                unsafe { restore_replayed_cursor(at) };
            }
            return std::ptr::null_mut();
        }
        TapAction::PassInjected => return event,
        TapAction::ProcessLocal => {}
    }
    // 回调里 panic 会直接终止进程：兜住，出错时放行并恢复光标。
    let verdict = catch_unwind(AssertUnwindSafe(|| {
        let mut verdict = Verdict::Pass;
        for ev in translate(state, kind, event).into_iter().flatten() {
            if (state.handler)(ev) == Verdict::Suppress {
                verdict = Verdict::Suppress;
            }
        }
        verdict
    }))
    .unwrap_or_else(|_| {
        set_cursor_captured(false, None);
        Verdict::Pass
    });
    match verdict {
        Verdict::Pass => event,
        Verdict::Suppress => std::ptr::null_mut(),
    }
}

/// 系统事件 → 平台无关事件。一个系统事件可能对应 0 个（不关心的键）或 2 个（Caps Lock）事件。
/// 回调里每个鼠标事件都会走到这里，用定长数组返回，不分配内存。
fn translate(state: &mut TapState, kind: u32, event: CGEventRef) -> [Option<CapturedEvent>; 2] {
    // SAFETY: 以下读取的都是回调期间有效的 event 的字段。
    unsafe {
        match kind {
            MOUSE_MOVED | LEFT_DRAGGED | RIGHT_DRAGGED | OTHER_DRAGGED => {
                // 挪过光标后的第一个移动事件带着那段"挪动"，不是手的移动（见 `WARPED`）。
                if WARPED.swap(false, Ordering::Relaxed) {
                    return [None, None];
                }
                let p = CGEventGetLocation(event);
                let dx = CGEventGetDoubleValueField(event, FIELD_DELTA_X);
                let dy = CGEventGetDoubleValueField(event, FIELD_DELTA_Y);
                // 事件里是移动后的位置；按约定上报移动前的位置（见 CapturedEvent::MouseMove）。
                // 直接上报移动后的位置会让调用方把位移算两遍，快速甩动时没到边就判成推出边缘。
                [
                    Some(CapturedEvent::MouseMove {
                        x: p.x - dx,
                        y: p.y - dy,
                        dx,
                        dy,
                    }),
                    None,
                ]
            }
            LEFT_DOWN | LEFT_UP | RIGHT_DOWN | RIGHT_UP | OTHER_DOWN | OTHER_UP => {
                let button = match kind {
                    LEFT_DOWN | LEFT_UP => MouseButton::Left,
                    RIGHT_DOWN | RIGHT_UP => MouseButton::Right,
                    _ => match CGEventGetIntegerValueField(event, FIELD_BUTTON_NUMBER) {
                        2 => MouseButton::Middle,
                        3 => MouseButton::Back,
                        4 => MouseButton::Forward,
                        _ => return [None, None],
                    },
                };
                let down = matches!(kind, LEFT_DOWN | RIGHT_DOWN | OTHER_DOWN);
                [Some(CapturedEvent::Button { button, down }), None]
            }
            SCROLL_WHEEL => {
                // 单位是"行"（触控板为小数），换算成 1/120 格并累积不足一个单位的余数。
                let ly = lines_to_units(CGEventGetDoubleValueField(event, FIELD_SCROLL_FIXED_1));
                let lx = -lines_to_units(CGEventGetDoubleValueField(event, FIELD_SCROLL_FIXED_2));
                state.scroll.0 += lx;
                state.scroll.1 += ly;
                let (dx, dy) = (state.scroll.0.trunc(), state.scroll.1.trunc());
                state.scroll.0 -= dx;
                state.scroll.1 -= dy;
                if dx == 0.0 && dy == 0.0 {
                    return [None, None];
                }
                [
                    Some(CapturedEvent::Wheel {
                        dx: dx as i32,
                        dy: dy as i32,
                    }),
                    None,
                ]
            }
            KEY_DOWN | KEY_UP => {
                let vk = CGEventGetIntegerValueField(event, FIELD_KEYCODE) as u16;
                let Some(code) = keymap::from_mac(vk) else {
                    return [None, None];
                };
                [
                    Some(CapturedEvent::Key {
                        code,
                        down: kind == KEY_DOWN,
                        repeat: CGEventGetIntegerValueField(event, FIELD_AUTOREPEAT) != 0,
                    }),
                    None,
                ]
            }
            FLAGS_CHANGED => {
                let vk = CGEventGetIntegerValueField(event, FIELD_KEYCODE) as u16;
                let Some(code) = keymap::from_mac(vk) else {
                    return [None, None];
                };
                if code == KeyCode::CAPS_LOCK {
                    // Caps Lock 每按一次只产生一个 flagsChanged，当作一次完整的按下 + 抬起。
                    return [
                        Some(CapturedEvent::Key {
                            code,
                            down: true,
                            repeat: false,
                        }),
                        Some(CapturedEvent::Key {
                            code,
                            down: false,
                            repeat: false,
                        }),
                    ];
                }
                let Some((_, device_bit)) = modifier_flags(code) else {
                    return [None, None];
                };
                [
                    Some(CapturedEvent::Key {
                        code,
                        down: CGEventGetFlags(event) & device_bit != 0,
                        repeat: false,
                    }),
                    None,
                ]
            }
            _ => [None, None],
        }
    }
}

#[derive(Default)]
pub struct MacCapture {
    run_loop: Option<usize>,
    thread: Option<JoinHandle<()>>,
    /// 通知输入线程退出。`CFRunLoopStop` 对还没开始运行的 run loop 不起作用，
    /// 只靠它的话，刚启动就停止会永远等不到线程结束。
    stop: Arc<AtomicBool>,
}

impl InputCapture for MacCapture {
    fn start(&mut self, handler: CaptureHandler) -> Result<(), PlatformError> {
        self.stop();
        // 只在本进程里查询权限（不经过窗口服务器），缺任何一项都不创建事件监听。
        let perms = crate::permissions();
        for p in [Permission::InputMonitoring, Permission::Accessibility] {
            if perms.state(p) != PermissionState::Granted {
                return Err(PlatformError::PermissionDenied(p));
            }
        }
        let (tx, rx) = mpsc::channel::<Result<usize, PlatformError>>();
        let thread = std::thread::Builder::new()
            .name("flowacross-event-tap".into())
            .spawn({
                self.stop = Arc::new(AtomicBool::new(false));
                let stop = self.stop.clone();
                move || run_tap(handler, tx, stop)
            })
            .map_err(|e| {
                PlatformError::Os(flow_core::tr!(
                    "无法创建输入线程：{e}",
                    "Couldn't create the input thread: {e}"
                ))
            })?;
        match rx.recv() {
            Ok(Ok(rl)) => {
                self.run_loop = Some(rl);
                self.thread = Some(thread);
                Ok(())
            }
            Ok(Err(e)) => {
                let _ = thread.join();
                Err(e)
            }
            Err(_) => Err(PlatformError::Os(
                flow_core::i18n::tr("输入线程意外退出", "The input thread exited unexpectedly")
                    .into(),
            )),
        }
    }

    fn stop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(rl) = self.run_loop.take() {
            // SAFETY: rl 是输入线程的 CFRunLoop，线程退出前一直有效；CFRunLoopStop 可跨线程调用。
            unsafe { CFRunLoopStop(rl as *mut c_void) };
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
        set_cursor_captured(false, None);
    }
}

impl Drop for MacCapture {
    fn drop(&mut self) {
        self.stop();
    }
}

fn run_tap(
    handler: CaptureHandler,
    ready: mpsc::Sender<Result<usize, PlatformError>>,
    stop: Arc<AtomicBool>,
) {
    let events = mask(MOUSE_MOVED)
        | mask(LEFT_DRAGGED)
        | mask(RIGHT_DRAGGED)
        | mask(OTHER_DRAGGED)
        | mask(LEFT_DOWN)
        | mask(LEFT_UP)
        | mask(RIGHT_DOWN)
        | mask(RIGHT_UP)
        | mask(OTHER_DOWN)
        | mask(OTHER_UP)
        | mask(SCROLL_WHEEL)
        | mask(KEY_DOWN)
        | mask(KEY_UP)
        | mask(FLAGS_CHANGED);
    let state = Box::into_raw(Box::new(TapState {
        handler,
        tap: std::ptr::null_mut(),
        scroll: (0.0, 0.0),
        replay: ReplayGuard::default(),
    }));
    // SAFETY: state 在 CFRunLoopRun 返回、tap 失效之后才释放；所有 CF 对象按 Create 规则释放。
    unsafe {
        let tap = CGEventTapCreate(
            SESSION_TAP,
            0,
            0,
            events,
            tap_callback,
            state as *mut c_void,
        );
        if tap.is_null() {
            drop(Box::from_raw(state));
            let _ = ready.send(Err(PlatformError::Os(
                flow_core::i18n::tr("系统拒绝创建键鼠监听（CGEventTapCreate 返回空）", "The system refused to create the keyboard and mouse listener (CGEventTapCreate returned null)").into(),
            )));
            return;
        }
        (*state).tap = tap;
        let source = CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0);
        let rl = CFRunLoopGetCurrent();
        CFRunLoopAddSource(rl, source, kCFRunLoopCommonModes);
        CGEventTapEnable(tap, true);
        let _ = ready.send(Ok(rl as usize));
        // 分段运行并检查退出标志：stop() 在 run loop 开始运行前调用时 CFRunLoopStop 是空操作，
        // 靠标志保证最多半秒后退出；正常情况下 CFRunLoopStop 让这次调用立即返回。
        while !stop.load(Ordering::Relaxed) {
            CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.5, 0);
        }
        CGEventTapEnable(tap, false);
        CFMachPortInvalidate(tap);
        CFRelease(source);
        CFRelease(tap);
        drop(Box::from_raw(state));
    }
}

// ---------------------------------------------------------------------------
// 光标锁定
// ---------------------------------------------------------------------------

static CURSOR_HIDDEN: Mutex<bool> = Mutex::new(false);

/// 刚用 `CGWarpMouseCursorPosition` 挪过光标：系统会把这段"挪动"算进下一个鼠标移动事件的位移里。
/// 那个事件不能当成手的移动——光标从离边还差几十点的地方被挪回边上，位移正好朝着屏幕外，
/// 会被判成"又推出了边缘"，键鼠刚回来就弹回去。捕获回调看到这个标记就丢掉那一个事件。
static WARPED: AtomicBool = AtomicBool::new(false);

/// 把光标挪到 `(x, y)`，紧接着重新关联鼠标（取消系统默认的 0.25 秒输入冻结）。
///
/// # Safety
/// 只调用 CoreGraphics 的光标接口，没有内存安全上的要求；标成 unsafe 是因为它们是外部函数。
unsafe fn warp_cursor(x: f64, y: f64) {
    unsafe {
        CGWarpMouseCursorPosition(CGPoint { x, y });
        CGAssociateMouseAndMouseCursorPosition(1);
    }
    WARPED.store(true, Ordering::Relaxed);
}

/// 把被重放事件拽走的光标拉回原位。
///
/// 未锁定光标时要紧接着重新关联鼠标，否则高频重放会不断重置系统默认的 0.25 秒本机输入冻结；
/// 正在控制远端（光标已隐藏并锁定）时不能重新关联，否则会破坏光标锁定。
/// 两种情况都标记 `WARPED`，避免下一次本机移动把拉回的位移算进相对位移里。
///
/// # Safety
/// 只调用 CoreGraphics 的光标接口，没有内存安全上的要求。
unsafe fn restore_replayed_cursor(at: CGPoint) {
    let captured = CURSOR_HIDDEN.lock().unwrap_or_else(|e| e.into_inner());
    if *captured {
        // SAFETY: 控制远端时保持鼠标与光标解绑，只把光标拉回原位。
        unsafe { CGWarpMouseCursorPosition(at) };
        WARPED.store(true, Ordering::Relaxed);
    } else {
        // SAFETY: 未锁定光标时按常规 warp 处理，取消 0.25 秒输入冻结。
        unsafe { warp_cursor(at.x, at.y) };
    }
}

pub fn set_cursor_captured(captured: bool, restore_at: Option<(f64, f64)>) {
    let mut hidden = CURSOR_HIDDEN.lock().unwrap_or_else(|e| e.into_inner());
    // SAFETY: 以下均为无副作用风险的 CoreGraphics 光标调用；隐藏/显示成对进行（由 hidden 记录）。
    unsafe {
        if captured {
            // 先把光标停到离开处（屏幕边上）再固定。触发切换的那次移动被拦下了，光标还停在它之前的
            // 位置，甩得快时离边有几十点：看起来像"还没贴边就切走了"，回来时从那里挪回边上的
            // 那一段还会被算成一次朝外的位移。
            if let Some((x, y)) = restore_at {
                warp_cursor(x, y);
            }
            CGAssociateMouseAndMouseCursorPosition(0);
            if !*hidden {
                let key = CFString::from_static_string("SetsCursorInBackground");
                let cid = _CGSDefaultConnection();
                CGSSetConnectionProperty(
                    cid,
                    cid,
                    key.as_concrete_TypeRef(),
                    CFBoolean::true_value().as_CFTypeRef(),
                );
                CGDisplayHideCursor(CGMainDisplayID());
                *hidden = true;
            }
        } else {
            match restore_at {
                Some((x, y)) => warp_cursor(x, y),
                None => {
                    CGAssociateMouseAndMouseCursorPosition(1);
                }
            }
            if *hidden {
                CGDisplayShowCursor(CGMainDisplayID());
                *hidden = false;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 注入
// ---------------------------------------------------------------------------

pub struct MacInjector {
    source: *mut c_void,
    pos: CGPoint,
    buttons: HashSet<MouseButton>,
    modifiers: HashSet<KeyCode>,
    last_click: Option<(MouseButton, Instant, CGPoint, i64)>,
    /// 高精度滚动里还不够 1 像素的余量（1/120 格），累计到下一次，慢速滚动才不会被丢掉。
    scroll_rem: (i32, i32),
    /// Caps Lock 是否打开。注入的 Caps Lock 按键不会改变系统的大写锁定状态，
    /// 所以自己记着，给之后的事件带上大写锁定标志。
    caps: bool,
}

// SAFETY: CGEventSource 可以在任意线程使用；注入器同一时间只被一个线程持有（外层有锁）。
unsafe impl Send for MacInjector {}

impl MacInjector {
    pub fn new() -> Result<Self, PlatformError> {
        // SAFETY: 创建事件源；查询当前光标位置的临时事件用完释放。
        unsafe {
            let source = CGEventSourceCreate(1); // kCGEventSourceStateHIDSystemState
            if source.is_null() {
                return Err(PlatformError::Os(
                    flow_core::i18n::tr("CGEventSourceCreate 失败", "CGEventSourceCreate failed")
                        .into(),
                ));
            }
            CGEventSourceSetLocalEventsSuppressionInterval(source, 0.0);
            let probe = CGEventCreate(std::ptr::null_mut());
            let pos = if probe.is_null() {
                CGPoint::default()
            } else {
                let p = CGEventGetLocation(probe);
                CFRelease(probe);
                p
            };
            Ok(Self {
                source,
                pos,
                buttons: HashSet::new(),
                modifiers: HashSet::new(),
                last_click: None,
                scroll_rem: (0, 0),
                // 从本机当前的大写锁定状态开始。
                caps: CGEventSourceFlagsState(1) & FLAG_CAPS != 0,
            })
        }
    }

    fn flags(&self) -> u64 {
        self.modifiers
            .iter()
            .filter_map(|&k| modifier_flags(k))
            .fold(if self.caps { FLAG_CAPS } else { 0 }, |acc, (g, d)| {
                acc | g | d
            })
    }

    /// 打上流界标记、带上当前修饰键后发送，并释放事件。
    /// `position_flags` 是键盘事件按键位固定带的标志（见 [`key_position_flags`]），鼠标事件传 0。
    fn post(&self, event: CGEventRef, position_flags: u64) -> Result<(), PlatformError> {
        if event.is_null() {
            return Err(PlatformError::Os(
                flow_core::i18n::tr(
                    "创建系统输入事件失败",
                    "Couldn't create the system input event",
                )
                .into(),
            ));
        }
        // SAFETY: event 由 CGEventCreate* 返回（+1），发送后释放。
        unsafe {
            CGEventSetIntegerValueField(event, FIELD_USER_DATA, INJECTED_MARK as i64);
            // 修饰键以远端按下的为准，整个覆盖掉事件源带进来的本机状态（包括 Fn）；
            // 小键盘 / Fn 标志只按键位补，否则方向键、Home/End、小键盘在部分程序里行为不对。
            CGEventSetFlags(event, self.flags() | position_flags);
            CGEventPost(HID_TAP, event);
            CFRelease(event);
        }
        Ok(())
    }

    fn drag_kind(&self) -> (u32, u32) {
        if self.buttons.contains(&MouseButton::Left) {
            (LEFT_DRAGGED, 0)
        } else if self.buttons.contains(&MouseButton::Right) {
            (RIGHT_DRAGGED, 1)
        } else if let Some(b) = self.buttons.iter().next() {
            (OTHER_DRAGGED, button_number(*b))
        } else {
            (MOUSE_MOVED, 0)
        }
    }
}

impl Drop for MacInjector {
    fn drop(&mut self) {
        // SAFETY: source 由 CGEventSourceCreate 创建。
        unsafe { CFRelease(self.source) };
    }
}

/// 静音、音量 +、音量 −、播放控制键在 macOS 上的"特殊键"编号（`NX_KEYTYPE_*`）；别的键返回 `None`。
///
/// 音量的三个键虽然有虚拟键码（`kVK_Mute` 等），但系统不认用它们合成的普通键盘事件：音量不变、
/// 也没有音量浮窗（用户反馈：PC 键盘上的音量旋钮切到 Mac 后不起作用）。真实键盘上它们走的是
/// 系统定义事件（`NSEventTypeSystemDefined`，子类型 8），注入时照这个格式发。播放控制键没有虚拟键码，
/// 只能这样发。Mac 没有"停止"键，按播放 / 暂停处理。
fn media_key_type(code: KeyCode) -> Option<i32> {
    match code {
        KeyCode(0x7F) => Some(7),                              // NX_KEYTYPE_MUTE
        KeyCode(0x80) => Some(0),                              // NX_KEYTYPE_SOUND_UP
        KeyCode(0x81) => Some(1),                              // NX_KEYTYPE_SOUND_DOWN
        KeyCode::PLAY_PAUSE | KeyCode::MEDIA_STOP => Some(16), // NX_KEYTYPE_PLAY
        KeyCode::NEXT_TRACK => Some(17),                       // NX_KEYTYPE_NEXT
        KeyCode::PREVIOUS_TRACK => Some(18),                   // NX_KEYTYPE_PREVIOUS
        _ => None,
    }
}

/// `-[NSEvent CGEvent]` 返回的 `CGEventRef` 指向的类型。只为了让 objc2 核对方法签名时类型编码对得上。
#[repr(C)]
struct CGEventOpaque([u8; 0]);

// SAFETY: 和 Objective-C 里 `struct __CGEvent *` 的类型编码一致，只通过指针使用。
unsafe impl objc2::RefEncode for CGEventOpaque {
    const ENCODING_REF: objc2::Encoding =
        objc2::Encoding::Pointer(&objc2::Encoding::Struct("__CGEvent", &[]));
}

/// 系统定义事件（`NSEventTypeSystemDefined`）。
const NS_SYSTEM_DEFINED: usize = 14;
/// 系统定义事件里表示"特殊键"的子类型（`NX_SUBTYPE_AUX_CONTROL_BUTTONS`）。
const SUBTYPE_AUX_CONTROL_BUTTONS: i16 = 8;

/// 特殊键事件的 (modifierFlags, data1)：`data1` 高 16 位是键的编号，接着 8 位是按下（0xA）/ 抬起（0xB），
/// 最低位是长按连发；`modifierFlags` 的 8–15 位和按下 / 抬起那一段相同。
fn media_key_fields(kind: i32, down: bool, repeat: bool) -> (usize, isize) {
    let state: isize = if down { 0xA } else { 0xB };
    let data1 = ((kind as isize) << 16) | (state << 8) | isize::from(down && repeat);
    ((state as usize) << 8, data1)
}

/// 创建一个特殊键事件交给 `f`（事件归自动释放池所有，只在 `f` 里有效）。创建不出来时返回 `None`。
fn with_media_key_event<R>(
    kind: i32,
    down: bool,
    repeat: bool,
    f: impl FnOnce(CGEventRef) -> R,
) -> Option<R> {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSPoint;

    let (flags, data1) = media_key_fields(kind, down, repeat);
    objc2::rc::autoreleasepool(|_| {
        // SAFETY: 参数类型和 `+[NSEvent otherEventWithType:location:modifierFlags:timestamp:
        // windowNumber:context:subtype:data1:data2:]` 的签名一致；`CGEvent` 返回的指针由 NSEvent 持有，
        // 只在这个自动释放池里用。
        unsafe {
            let event: Option<Retained<AnyObject>> = msg_send![
                class!(NSEvent),
                otherEventWithType: NS_SYSTEM_DEFINED,
                location: NSPoint::new(0.0, 0.0),
                modifierFlags: flags,
                timestamp: 0.0f64,
                windowNumber: 0isize,
                context: std::ptr::null::<AnyObject>(),
                subtype: SUBTYPE_AUX_CONTROL_BUTTONS,
                data1: data1,
                data2: -1isize,
            ];
            let event = event?;
            let cg: *mut CGEventOpaque = msg_send![&*event, CGEvent];
            (!cg.is_null()).then(|| f(cg.cast()))
        }
    })
}

/// 注入静音 / 音量键。不带远端的修饰键：系统只看键的编号（⌥⇧ 微调音量这类组合不支持）。
fn post_media_key(kind: i32, down: bool, repeat: bool) -> Result<(), PlatformError> {
    with_media_key_event(kind, down, repeat, |event| {
        // SAFETY: event 在回调期间有效；CGEventPost 会复制事件。
        unsafe {
            CGEventSetIntegerValueField(event, FIELD_USER_DATA, INJECTED_MARK as i64);
            CGEventPost(HID_TAP, event);
        }
    })
    .ok_or_else(|| {
        PlatformError::Os(
            flow_core::i18n::tr(
                "创建系统媒体键事件失败",
                "Couldn't create the system media key event",
            )
            .into(),
        )
    })
}

fn button_number(b: MouseButton) -> u32 {
    match b {
        MouseButton::Left => 0,
        MouseButton::Right => 1,
        MouseButton::Middle => 2,
        MouseButton::Back => 3,
        MouseButton::Forward => 4,
    }
}

/// 滚轮一格滚几行。macOS 自己的鼠标驱动会按滚动快慢加速，注入的事件没有这层加速：
/// 一格只滚 1 行的话，翻网页要滚半天（用户反馈）。3 行是 Windows 和多数 Linux 桌面的默认值。
const LINES_PER_NOTCH: i32 = 3;
/// 高精度滚动（触控板、高分辨率滚轮）里多少个单位（1/120 格）算 1 个像素。
/// 一行大约 10 个像素，和上面保持一致：一格 = 3 行 ≈ 30 像素 = 120 个单位。
const UNITS_PER_PIXEL: i32 = 4;

/// 本机滚动的行数换成流界的滚动量（1/120 格）。和注入时用同一个约定：3 行算一格。
///
/// 早先是 1 行算一格。那样从 Mac 滚 1 行，Windows 和 Linux 会滚一整格（3 行），一直偏快；
/// 注入端改成一格 3 行之后，Mac 控制 Mac 更是会变成 3 倍。两头用同一个比例，各个方向才对得上。
fn lines_to_units(lines: f64) -> f64 {
    lines * 120.0 / f64::from(LINES_PER_NOTCH)
}

/// 系统的大写锁定现在是否打开。
pub fn caps_lock_on() -> bool {
    // SAFETY: 只读查询当前的修饰键状态（1 = HID 系统状态），任何线程都可以调用。
    unsafe { CGEventSourceFlagsState(1) & FLAG_CAPS != 0 }
}

/// 流界的滚动量（1/120 格，向上、向右为正）换成 macOS 滚动事件的参数：(单位：1 行 / 0 像素, 纵向, 横向)。
/// 整格滚动按"行"发，其余按像素发；不足 1 像素的留在 `rem` 里攒到下一次，否则慢速滚动每次都被整除成 0。
/// macOS 的横向正方向和流界相反。
fn scroll_amounts(dx: i32, dy: i32, rem: &mut (i32, i32)) -> (u32, i32, i32) {
    if dx % 120 == 0 && dy % 120 == 0 {
        *rem = (0, 0);
        (1, dy / 120 * LINES_PER_NOTCH, -dx / 120 * LINES_PER_NOTCH)
    } else {
        let (ax, ay) = (rem.0 + dx, rem.1 + dy);
        *rem = (ax % UNITS_PER_PIXEL, ay % UNITS_PER_PIXEL);
        (0, ay / UNITS_PER_PIXEL, -ax / UNITS_PER_PIXEL)
    }
}

impl InputInjector for MacInjector {
    fn set_caps_lock(&mut self, on: bool) -> Result<(), PlatformError> {
        // 注入的按键带不带大写锁定标志只看这个状态（注入的 Caps Lock 本来就不改系统的大写锁定）。
        self.caps = on;
        Ok(())
    }

    fn move_to(&mut self, display_local_id: &str, x: f64, y: f64) -> Result<(), PlatformError> {
        let id = display_local_id
            .parse::<u32>()
            // SAFETY: 无参数查询。
            .unwrap_or_else(|_| unsafe { CGMainDisplayID() });
        // SAFETY: 无效的显示器 ID 返回空矩形，不会出错。
        let mut b = unsafe { CGDisplayBounds(id) };
        if b.size.x <= 0.0 {
            // SAFETY: 同上。
            b = unsafe { CGDisplayBounds(CGMainDisplayID()) };
        }
        let to = CGPoint {
            x: b.origin.x + x.clamp(0.0, (b.size.x - 0.01).max(0.0)),
            y: b.origin.y + y.clamp(0.0, (b.size.y - 0.01).max(0.0)),
        };
        let (kind, button) = self.drag_kind();
        // SAFETY: 创建事件，post 负责释放。
        let ev = unsafe { CGEventCreateMouseEvent(self.source, kind, to, button) };
        if !ev.is_null() {
            // SAFETY: ev 有效。
            unsafe {
                CGEventSetIntegerValueField(ev, FIELD_DELTA_X, (to.x - self.pos.x).round() as i64);
                CGEventSetIntegerValueField(ev, FIELD_DELTA_Y, (to.y - self.pos.y).round() as i64);
            }
        }
        self.pos = to;
        self.post(ev, 0)
    }

    fn button(&mut self, button: MouseButton, down: bool) -> Result<(), PlatformError> {
        let kind = match (button, down) {
            (MouseButton::Left, true) => LEFT_DOWN,
            (MouseButton::Left, false) => LEFT_UP,
            (MouseButton::Right, true) => RIGHT_DOWN,
            (MouseButton::Right, false) => RIGHT_UP,
            (_, true) => OTHER_DOWN,
            (_, false) => OTHER_UP,
        };
        // 连击计数：同一按钮在 0.5 秒内、位置几乎不变时算双击 / 三击。
        let clicks = if down {
            let n = match self.last_click {
                Some((b, t, p, n))
                    if b == button
                        && t.elapsed().as_millis() < 500
                        && (p.x - self.pos.x).abs() < 4.0
                        && (p.y - self.pos.y).abs() < 4.0 =>
                {
                    n + 1
                }
                _ => 1,
            };
            self.last_click = Some((button, Instant::now(), self.pos, n));
            self.buttons.insert(button);
            n
        } else {
            self.buttons.remove(&button);
            self.last_click.map(|c| c.3).unwrap_or(1)
        };
        // SAFETY: 创建事件并设置字段，post 负责释放。
        unsafe {
            let ev = CGEventCreateMouseEvent(self.source, kind, self.pos, button_number(button));
            if !ev.is_null() {
                CGEventSetIntegerValueField(ev, FIELD_BUTTON_NUMBER, button_number(button) as i64);
                CGEventSetIntegerValueField(ev, FIELD_CLICK_STATE, clicks);
            }
            self.post(ev, 0)
        }
    }

    fn wheel(&mut self, dx: i32, dy: i32) -> Result<(), PlatformError> {
        let (units, wy, wx) = scroll_amounts(dx, dy, &mut self.scroll_rem);
        if wx == 0 && wy == 0 {
            return Ok(());
        }
        // SAFETY: 创建事件，post 负责释放。
        let ev = unsafe { CGEventCreateScrollWheelEvent2(self.source, units, 2, wy, wx, 0) };
        self.post(ev, 0)
    }

    fn key(&mut self, code: KeyCode, down: bool, repeat: bool) -> Result<(), PlatformError> {
        if let Some(kind) = media_key_type(code) {
            return post_media_key(kind, down, repeat);
        }
        let Some(vk) = keymap::to_mac(code) else {
            return Ok(());
        };
        // Caps Lock：系统里每按一次只有一个 flagsChanged（捕获端也是这样拆成按下 + 抬起的）。
        // 按下时切换状态并发一个 flagsChanged，抬起不发。
        let is_caps = code == KeyCode::CAPS_LOCK;
        if is_caps {
            if !down || repeat {
                return Ok(());
            }
            self.caps = !self.caps;
        }
        let is_modifier = is_caps || modifier_flags(code).is_some();
        if modifier_flags(code).is_some() {
            if down {
                self.modifiers.insert(code);
            } else {
                self.modifiers.remove(&code);
            }
        }
        // SAFETY: 创建事件并设置字段，post 负责释放。
        unsafe {
            let ev = CGEventCreateKeyboardEvent(self.source, vk, down);
            if !ev.is_null() {
                if is_modifier {
                    CGEventSetType(ev, FLAGS_CHANGED);
                }
                if repeat {
                    CGEventSetIntegerValueField(ev, FIELD_AUTOREPEAT, 1);
                }
            }
            self.post(ev, key_position_flags(vk))
        }
    }
}

// ---------------------------------------------------------------------------
// 剪贴板
// ---------------------------------------------------------------------------

/// 系统剪贴板（NSPasteboard：纯文本、文件 URL 和图片）。
pub struct MacClipboard;

impl crate::ClipboardAccess for MacClipboard {
    fn get_text(&mut self) -> Result<Option<String>, PlatformError> {
        objc2::rc::autoreleasepool(|_| {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            // SAFETY: NSPasteboardTypeString 是 AppKit 导出的常量。
            let text = pb.stringForType(unsafe { objc2_app_kit::NSPasteboardTypeString });
            Ok(text.map(|s| s.to_string()))
        })
    }

    fn set_text(&mut self, text: &str) -> Result<(), PlatformError> {
        objc2::rc::autoreleasepool(|_| {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            pb.clearContents();
            let s = objc2_foundation::NSString::from_str(text);
            // SAFETY: 同上。
            if pb.setString_forType(&s, unsafe { objc2_app_kit::NSPasteboardTypeString }) {
                Ok(())
            } else {
                Err(PlatformError::Os(
                    flow_core::i18n::tr("写入剪贴板失败", "Couldn't write to the clipboard").into(),
                ))
            }
        })
    }

    fn get_files(&mut self) -> Result<Option<Vec<std::path::PathBuf>>, PlatformError> {
        use objc2_foundation::{NSString, NSURL};
        objc2::rc::autoreleasepool(|_| {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            let Some(items) = pb.pasteboardItems() else {
                return Ok(None);
            };
            let file_url = NSString::from_str("public.file-url");
            let mut out = Vec::new();
            for item in items.iter() {
                let Some(s) = item.stringForType(&file_url) else {
                    continue;
                };
                let Some(url) = NSURL::URLWithString(&s) else {
                    continue;
                };
                // Finder 有时给的是文件引用 URL（file:///.file/id=…），先换成路径 URL。
                let url = url.filePathURL().unwrap_or(url);
                if let Some(path) = url.path() {
                    out.push(std::path::PathBuf::from(path.to_string()));
                }
            }
            Ok((!out.is_empty()).then_some(out))
        })
    }

    fn set_files(&mut self, paths: &[std::path::PathBuf]) -> Result<(), PlatformError> {
        use objc2::rc::Retained;
        use objc2::runtime::ProtocolObject;
        use objc2_app_kit::NSPasteboardWriting;
        use objc2_foundation::{NSArray, NSString, NSURL};
        objc2::rc::autoreleasepool(|_| {
            let urls: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = paths
                .iter()
                .map(|p| {
                    let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
                    ProtocolObject::from_retained(url)
                })
                .collect();
            let array = NSArray::from_retained_slice(&urls);
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            pb.clearContents();
            if pb.writeObjects(&array) {
                Ok(())
            } else {
                Err(PlatformError::Os(
                    flow_core::i18n::tr("写入剪贴板失败", "Couldn't write to the clipboard").into(),
                ))
            }
        })
    }

    fn get_image(&mut self) -> Result<Option<Vec<u8>>, PlatformError> {
        use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
        use objc2_foundation::NSDictionary;
        objc2::rc::autoreleasepool(|_| {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            // SAFETY: NSPasteboardTypePNG / TIFF 是 AppKit 导出的常量。
            let (png, tiff) = unsafe {
                (
                    objc2_app_kit::NSPasteboardTypePNG,
                    objc2_app_kit::NSPasteboardTypeTIFF,
                )
            };
            // 截图直接就是 PNG。
            if let Some(data) = pb.dataForType(png) {
                return Ok(Some(data.to_vec()));
            }
            // 预览、浏览器等复制的图片常常只有 TIFF：转成 PNG。
            let Some(data) = pb.dataForType(tiff) else {
                return Ok(None);
            };
            let Some(rep) = NSBitmapImageRep::imageRepWithData(&data) else {
                return Ok(None);
            };
            // SAFETY: 属性字典为空，类型是 AppKit 定义的 PNG。
            let converted = unsafe {
                rep.representationUsingType_properties(
                    NSBitmapImageFileType::PNG,
                    &NSDictionary::new(),
                )
            };
            Ok(converted.map(|d| d.to_vec()))
        })
    }

    fn set_image(&mut self, image: &crate::ClipboardImage) -> Result<(), PlatformError> {
        objc2::rc::autoreleasepool(|_| {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            pb.clearContents();
            let data = objc2_foundation::NSData::with_bytes(image.png());
            // SAFETY: 同上。
            if pb.setData_forType(Some(&data), unsafe { objc2_app_kit::NSPasteboardTypePNG }) {
                Ok(())
            } else {
                Err(PlatformError::Os(
                    flow_core::i18n::tr("写入剪贴板失败", "Couldn't write to the clipboard").into(),
                ))
            }
        })
    }

    fn change_count(&self) -> u64 {
        objc2::rc::autoreleasepool(|_| {
            objc2_app_kit::NSPasteboard::generalPasteboard().changeCount() as u64
        })
    }

    fn is_synced_from_another_device(&mut self) -> bool {
        objc2::rc::autoreleasepool(|_| {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            // 通用剪贴板推过来的内容带这个标记类型。`types` 只列类型，不会去取数据。
            let marker = objc2_foundation::NSString::from_str(REMOTE_CLIPBOARD_TYPE);
            pb.types()
                .is_some_and(|types| types.iter().any(|t| t.isEqualToString(&marker)))
        })
    }
}

/// 「通用剪贴板」（同一个 Apple 账户的设备之间）同步来的内容在剪贴板里带的标记类型。
const REMOTE_CLIPBOARD_TYPE: &str = "com.apple.is-remote-clipboard";

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ClipboardAccess;

    #[test]
    fn only_old_injected_events_are_treated_as_replays() {
        assert!(!stale_injected(0, 0));
        assert!(!stale_injected(10_000_000_000, 0));
        assert!(!stale_injected(10_000_000, 9_000_000));
        // 时间戳略晚于当前时刻（时钟微抖动）不会下溢，也不会误判。
        assert!(!stale_injected(9_000_000, 10_000_000));
        // 恰好 2 秒不判为旧事件，超过 2 秒才判为重放。
        assert!(!stale_injected(STALE_INJECTED_NS + 1, 1));
        assert!(stale_injected(STALE_INJECTED_NS + 2, 1));
        assert!(stale_injected(10_000_000_000, 1));
    }

    #[test]
    fn stale_click_before_first_move_drops_without_warping() {
        let mut guard = ReplayGuard::default();
        let now = 20_000_000_000;
        let old_ts = now - STALE_INJECTED_NS - 1_000_000_000;

        // 首次移动之前收到重放的旧点击/旧移动：直接丢弃，不拉回光标（不能拉到 (0, 0)），
        // 也不会把旧坐标记成有效光标位置。
        for kind in [LEFT_DOWN, LEFT_UP, RIGHT_DOWN, OTHER_DOWN, MOUSE_MOVED] {
            let action = guard.inspect(
                kind,
                true,
                || (now, old_ts),
                || CGPoint {
                    x: 1000.0,
                    y: 700.0,
                },
            );
            assert_eq!(action, TapAction::Drop { warp_to: None }, "kind={kind}");
            assert_eq!(guard.last_cursor, None);
        }

        // 收到第一次正常移动之后，再收到旧点击才拉回该移动位置。
        let cursor = CGPoint { x: 320.0, y: 240.0 };
        assert_eq!(
            guard.inspect(MOUSE_MOVED, true, || (now, now - 1_000_000), || cursor),
            TapAction::PassInjected
        );
        assert_eq!(guard.last_cursor, Some(cursor));

        assert_eq!(
            guard.inspect(
                LEFT_DOWN,
                true,
                || (now, old_ts),
                || CGPoint {
                    x: 1000.0,
                    y: 700.0,
                }
            ),
            TapAction::Drop {
                warp_to: Some(cursor),
            }
        );

        // 重放的旧键盘事件丢弃但不拉回光标。
        assert_eq!(
            guard.inspect(KEY_DOWN, true, || (now, old_ts), CGPoint::default),
            TapAction::Drop { warp_to: None }
        );
    }

    #[test]
    fn rapid_clicks_within_two_seconds_pass_through() {
        let mut guard = ReplayGuard::default();
        let pos = CGPoint { x: 400.0, y: 300.0 };
        let base = 10_000_000_000;

        assert_eq!(
            guard.inspect(MOUSE_MOVED, true, || (base, base - 1_000_000), || pos),
            TapAction::PassInjected
        );

        // 两秒内快速双击 / 三击 / 连点：每次注入事件时间戳都是新鲜的，均放行不丢弃。
        let offsets_ms = [50u64, 100, 200, 250, 400, 450, 1200, 1250, 1950, 1990];
        for (idx, ms) in offsets_ms.into_iter().enumerate() {
            let now = base + ms * 1_000_000;
            let ts = now - 2_000_000; // 刚注入 2ms 到达 tap
            let kind = if idx % 2 == 0 { LEFT_DOWN } else { LEFT_UP };
            assert_eq!(
                guard.inspect(kind, true, || (now, ts), || pos),
                TapAction::PassInjected
            );
        }

        // 即使单次注入延迟恰好到 2 秒边界（含）也不丢弃。
        let boundary_now = base + 3_000_000_000;
        assert_eq!(
            guard.inspect(
                LEFT_DOWN,
                true,
                || (boundary_now, boundary_now - STALE_INJECTED_NS),
                || pos
            ),
            TapAction::PassInjected
        );

        // 本机点击不走注入重放判定，始终交给本机捕获流程。
        assert_eq!(
            guard.inspect(LEFT_DOWN, false, || unreachable!(), || pos),
            TapAction::ProcessLocal
        );
        assert_eq!(guard.last_cursor, Some(pos));
    }

    #[test]
    fn remote_drag_passes_through_and_tracks_cursor_across_long_duration() {
        let mut guard = ReplayGuard::default();
        let start = CGPoint { x: 100.0, y: 100.0 };
        let t0 = 50_000_000_000;

        // 移动到起点并按下左键。
        assert_eq!(
            guard.inspect(MOUSE_MOVED, true, || (t0, t0 - 1_000_000), || start),
            TapAction::PassInjected
        );
        assert_eq!(
            guard.inspect(
                LEFT_DOWN,
                true,
                || (t0 + 20_000_000, t0 + 19_000_000),
                || start
            ),
            TapAction::PassInjected
        );

        // 拖拽持续 5 秒（远超 2 秒阈值）：每次 DRAGGED 都有新鲜时间戳，全部放行且更新光标位置。
        let steps = [
            (500u64, CGPoint { x: 200.0, y: 150.0 }),
            (1500, CGPoint { x: 350.0, y: 250.0 }),
            (3000, CGPoint { x: 500.0, y: 350.0 }),
            (4500, CGPoint { x: 620.0, y: 410.0 }),
        ];
        for (ms, p) in steps {
            let now = t0 + ms * 1_000_000;
            assert_eq!(
                guard.inspect(LEFT_DRAGGED, true, || (now, now - 1_000_000), || p),
                TapAction::PassInjected
            );
            assert_eq!(guard.last_cursor, Some(p));
        }

        // 拖拽途中若混入一条 20 秒前的重放 LEFT_UP：拉回到最新拖拽位置并丢弃，不打断拖拽。
        let mid_now = t0 + 4_600_000_000;
        let stale_ts = mid_now - 20_000_000_000;
        let latest_drag_pos = CGPoint { x: 620.0, y: 410.0 };
        assert_eq!(
            guard.inspect(
                LEFT_UP,
                true,
                || (mid_now, stale_ts),
                || CGPoint {
                    x: 1000.0,
                    y: 700.0,
                }
            ),
            TapAction::Drop {
                warp_to: Some(latest_drag_pos),
            }
        );

        // 正常抬起左键完成拖拽。
        let end_now = t0 + 5_000_000_000;
        assert_eq!(
            guard.inspect(
                LEFT_UP,
                true,
                || (end_now, end_now - 1_000_000),
                || latest_drag_pos
            ),
            TapAction::PassInjected
        );

        // 右键和其他按键拖拽同样跟踪最新光标位置。
        let p_right = CGPoint { x: 700.0, y: 420.0 };
        assert_eq!(
            guard.inspect(
                RIGHT_DRAGGED,
                true,
                || (end_now + 10_000_000, end_now + 9_000_000),
                || p_right
            ),
            TapAction::PassInjected
        );
        assert_eq!(guard.last_cursor, Some(p_right));

        let p_other = CGPoint { x: 720.0, y: 430.0 };
        assert_eq!(
            guard.inspect(
                OTHER_DRAGGED,
                true,
                || (end_now + 20_000_000, end_now + 19_000_000),
                || p_other
            ),
            TapAction::PassInjected
        );
        assert_eq!(guard.last_cursor, Some(p_other));
    }

    #[test]
    fn tap_callback_handles_real_cgevents_for_replay_clicks_and_drag() {
        #[link(name = "CoreGraphics", kind = "framework")]
        unsafe extern "C" {
            fn CGEventSetTimestamp(event: CGEventRef, timestamp: u64);
        }

        let mut state = TapState {
            handler: Box::new(|_| Verdict::Pass),
            tap: std::ptr::null_mut(),
            scroll: (0.0, 0.0),
            replay: ReplayGuard::default(),
        };
        let user = (&mut state as *mut TapState).cast::<c_void>();

        let run_mouse = |kind: u32, at: CGPoint, ts: u64, user: *mut c_void| -> bool {
            // SAFETY: 只创建并释放临时 CGEvent，不向系统发送事件。
            unsafe {
                let ev = CGEventCreateMouseEvent(std::ptr::null_mut(), kind, at, 0);
                assert!(!ev.is_null());
                CGEventSetIntegerValueField(ev, FIELD_USER_DATA, INJECTED_MARK as i64);
                CGEventSetTimestamp(ev, ts);
                let out = tap_callback(std::ptr::null(), kind, ev, user);
                let passed = out == ev;
                if !passed {
                    assert!(out.is_null());
                }
                CFRelease(ev);
                passed
            }
        };

        // SAFETY: 读取当前系统单调启动时间（纳秒）。
        let now = unsafe { clock_gettime_nsec_np(CLOCK_UPTIME_RAW) };
        assert!(now > 0);

        // 场景 a：首次移动之前收到重放旧点击（比当前早 5 秒）——丢弃、不崩溃、不触发光标拉回。
        let stale_ts = now.saturating_sub(STALE_INJECTED_NS + 3_000_000_000).max(1);
        if stale_injected(now, stale_ts) {
            assert!(!run_mouse(
                LEFT_DOWN,
                CGPoint {
                    x: 1000.0,
                    y: 700.0
                },
                stale_ts,
                user
            ));
            assert_eq!(state.replay.last_cursor, None);
        }

        // 场景 b：两秒内重复点击（快速双击）——全部放行。
        let click_pos = CGPoint { x: 250.0, y: 180.0 };
        for kind in [LEFT_DOWN, LEFT_UP, LEFT_DOWN, LEFT_UP] {
            // SAFETY: 读取当前时间戳，模拟刚注入的事件。
            let ts = unsafe { clock_gettime_nsec_np(CLOCK_UPTIME_RAW) };
            assert!(run_mouse(kind, click_pos, ts, user));
        }

        // 场景 c：正常远程拖拽（移动 -> 按下 -> 拖拽 -> 抬起）——全程放行且记录拖拽终点。
        let drag_steps = [
            (MOUSE_MOVED, CGPoint { x: 120.0, y: 80.0 }),
            (LEFT_DOWN, CGPoint { x: 120.0, y: 80.0 }),
            (LEFT_DRAGGED, CGPoint { x: 220.0, y: 160.0 }),
            (LEFT_DRAGGED, CGPoint { x: 340.0, y: 260.0 }),
            (LEFT_UP, CGPoint { x: 340.0, y: 260.0 }),
        ];
        for (kind, pos) in drag_steps {
            // SAFETY: 读取当前时间戳，模拟刚注入的事件。
            let ts = unsafe { clock_gettime_nsec_np(CLOCK_UPTIME_RAW) };
            assert!(run_mouse(kind, pos, ts, user));
        }
        assert_eq!(
            state.replay.last_cursor,
            Some(CGPoint { x: 340.0, y: 260.0 })
        );

        // 已有光标记录时，旧键盘重放事件也应丢弃且不触发光标拉回。
        if stale_injected(now, stale_ts) {
            // SAFETY: 只创建并释放临时键盘事件，不发送、不触发 warp。
            unsafe {
                let ev = CGEventCreateKeyboardEvent(std::ptr::null_mut(), 0, true);
                assert!(!ev.is_null());
                CGEventSetIntegerValueField(ev, FIELD_USER_DATA, INJECTED_MARK as i64);
                CGEventSetTimestamp(ev, stale_ts);
                let out = tap_callback(std::ptr::null(), KEY_DOWN, ev, user);
                assert!(out.is_null());
                CFRelease(ev);
            }
        }
    }

    #[test]
    fn captured_lines_and_injected_lines_use_the_same_ratio() {
        // 本机滚 3 行 = 一格；对方是 Mac 的话注入回去还是 3 行，不会越传越快。
        assert_eq!(lines_to_units(3.0), 120.0);
        assert_eq!(lines_to_units(-1.0), -40.0);
        let mut rem = (0, 0);
        assert_eq!(
            scroll_amounts(0, lines_to_units(3.0) as i32, &mut rem),
            (1, 3, 0)
        );
        // 只滚 1 行：按像素发，约 10 个像素，也就是 1 行。
        assert_eq!(
            scroll_amounts(0, lines_to_units(1.0) as i32, &mut rem),
            (0, 10, 0)
        );
    }

    #[test]
    fn one_wheel_notch_scrolls_three_lines() {
        let mut rem = (0, 0);
        // 向下一格：按行发，3 行。
        assert_eq!(scroll_amounts(0, -120, &mut rem), (1, -3, 0));
        assert_eq!(scroll_amounts(0, 240, &mut rem), (1, 6, 0));
        // 横向：macOS 的方向和流界相反。
        assert_eq!(scroll_amounts(120, 0, &mut rem), (1, 0, -3));
        assert_eq!(rem, (0, 0));
    }

    #[test]
    fn partial_notches_scroll_by_pixels_and_keep_the_remainder() {
        let mut rem = (0, 0);
        // 半格 ≈ 15 个像素。
        assert_eq!(scroll_amounts(0, -60, &mut rem), (0, -15, 0));
        // 不足 1 像素的攒起来：3 + 3 个单位凑成 1 个像素，余 2。
        assert_eq!(scroll_amounts(0, 3, &mut rem), (0, 0, 0));
        assert_eq!(rem, (0, 3));
        assert_eq!(scroll_amounts(0, 3, &mut rem), (0, 1, 0));
        assert_eq!(rem, (0, 2));
        // 之后来了整格：余量清掉。
        assert_eq!(scroll_amounts(0, 120, &mut rem), (1, 3, 0));
        assert_eq!(rem, (0, 0));
    }

    #[test]
    fn volume_keys_are_injected_as_system_defined_events() {
        // 只有静音、音量和播放控制键走特殊键事件。
        assert_eq!(media_key_type(KeyCode(0x7F)), Some(7));
        assert_eq!(media_key_type(KeyCode(0x80)), Some(0));
        assert_eq!(media_key_type(KeyCode(0x81)), Some(1));
        assert_eq!(media_key_type(KeyCode::PLAY_PAUSE), Some(16));
        assert_eq!(media_key_type(KeyCode::NEXT_TRACK), Some(17));
        assert_eq!(media_key_type(KeyCode::PREVIOUS_TRACK), Some(18));
        assert_eq!(media_key_type(KeyCode::A), None);
        assert_eq!(media_key_type(KeyCode::LEFT_SHIFT), None);
        // 音量 − 按下、长按连发、抬起；静音抬起。
        assert_eq!(media_key_fields(1, true, false), (0xA00, 0x1_0A00));
        assert_eq!(media_key_fields(1, true, true), (0xA00, 0x1_0A01));
        assert_eq!(media_key_fields(1, false, true), (0xB00, 0x1_0B00));
        assert_eq!(media_key_fields(7, false, false), (0xB00, 0x7_0B00));
        // 真的能创建出系统定义事件（只创建、不发送，不会动这台电脑的音量）。
        unsafe extern "C" {
            fn CGEventGetType(event: CGEventRef) -> u32;
        }
        // SAFETY: 回调里的事件有效。
        let kind = with_media_key_event(0, true, false, |ev| unsafe { CGEventGetType(ev) });
        assert_eq!(kind, Some(NS_SYSTEM_DEFINED as u32));
    }

    #[test]
    fn position_flags_follow_key_position() {
        let flags = |usage: u16| key_position_flags(keymap::to_mac(KeyCode(usage)).unwrap());
        // 字母、数字、回车、空格不带任何标志（带 Fn 会触发听写、表情等系统快捷键）
        for usage in [0x04, 0x07, 0x08, 0x1E, 0x28, 0x2C] {
            assert_eq!(flags(usage), 0, "usage {usage:#x}");
        }
        // 方向键
        for usage in 0x4F..=0x52 {
            assert_eq!(flags(usage), FLAG_NUMPAD | FLAG_FN, "usage {usage:#x}");
        }
        // F1–F12、Home / Page Up / 向前删除 / End / Page Down
        for usage in (0x3A..=0x45).chain(0x4A..=0x4E) {
            assert_eq!(flags(usage), FLAG_FN, "usage {usage:#x}");
        }
        // 小键盘
        for usage in 0x53..=0x63 {
            assert_eq!(flags(usage), FLAG_NUMPAD, "usage {usage:#x}");
        }
    }

    /// 会改写系统剪贴板，默认不运行：cargo test -p flow-platform -- --ignored
    #[test]
    #[ignore]
    fn clipboard_round_trip() {
        let mut cb = MacClipboard;
        let before = cb.get_text().unwrap();
        let count = cb.change_count();
        cb.set_text("流界剪贴板测试 ✓").unwrap();
        assert!(cb.change_count() > count);
        assert_eq!(cb.get_text().unwrap().as_deref(), Some("流界剪贴板测试 ✓"));
        if let Some(t) = before {
            cb.set_text(&t).unwrap();
        }
    }

    /// 会改写系统剪贴板，默认不运行：cargo test -p flow-platform -- --ignored
    #[test]
    #[ignore]
    fn content_synced_from_another_device_is_recognized() {
        let mut cb = MacClipboard;
        let before = cb.get_text().unwrap();
        cb.set_text("本机复制的").unwrap();
        assert!(!cb.is_synced_from_another_device());
        // 模拟通用剪贴板：内容之外多一个标记类型。
        objc2::rc::autoreleasepool(|_| {
            let pb = objc2_app_kit::NSPasteboard::generalPasteboard();
            let marker = objc2_foundation::NSString::from_str(REMOTE_CLIPBOARD_TYPE);
            let data = objc2_foundation::NSData::with_bytes(b"1");
            assert!(pb.setData_forType(Some(&data), &marker));
        });
        assert!(cb.is_synced_from_another_device());
        cb.set_text(before.as_deref().unwrap_or("")).unwrap();
        assert!(!cb.is_synced_from_another_device());
    }

    /// 会改写系统剪贴板，默认不运行：cargo test -p flow-platform -- --ignored
    #[test]
    #[ignore]
    fn clipboard_image_round_trip() {
        // 1×1 的红色 PNG。
        let mut png = Vec::new();
        let mut encoder = png::Encoder::new(&mut png, 1, 1);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&[255, 0, 0]).unwrap();
        writer.finish().unwrap();

        let mut cb = MacClipboard;
        let count = cb.change_count();
        let image = crate::ClipboardImage::from_png(png.clone()).unwrap();
        cb.set_image(&image).unwrap();
        assert!(cb.change_count() > count);
        assert_eq!(cb.get_image().unwrap(), Some(png));
        // 图片不是文字也不是文件。
        assert_eq!(cb.get_text().unwrap(), None);
        assert_eq!(cb.get_files().unwrap(), None);
        assert!(crate::ClipboardImage::from_png(b"not png".to_vec()).is_none());
    }
}
