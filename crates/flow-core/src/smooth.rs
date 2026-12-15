//! 被控端的鼠标位置平滑：网络短暂停顿时不让光标停住再跳过去。
//!
//! Wi‑Fi 常有几十毫秒收不到包的停顿。直接照收到的位置移动光标，停顿期间光标不动，
//! 恢复后一下跳到新位置，看起来一顿一顿的。这里分两步处理：
//!
//! - **顺势走**：比正常间隔晚了一点还没收到新位置时，按停顿前的速度继续移动，越走越慢，
//!   时间和距离都有上限。只有控制方停手后会补发位置（见 [`crate::throttle::MoveThrottle::with_tail`]）
//!   时才这样做，否则分不清是网络停顿还是手停了，每次停手都会冲过头。
//! - **平滑追上**：停顿后收到的位置和光标现在的位置有差距时，在几十毫秒内追过去，不硬跳。
//!
//! 网络正常时收到什么位置就用什么位置，不增加延迟。点击、滚轮、按键前控制方会在可靠流上
//! 补发准确位置，收到后用 [`MoveSmoother::snap`] 直接落到那里。时间由调用方以毫秒传入。

use std::collections::VecDeque;

/// 超过这么久没收到新位置，就开始顺势走。发送间隔是 4 毫秒、停手后 8 毫秒就有补发。
const GAP_MS: u64 = 16;
/// 隔了这么久才收到新位置，就算停顿过，有差距时平滑追上。
const STALL_MS: u64 = 24;
/// 最多顺势走这么久，之后停在原地等。
const PREDICT_MS: u64 = 100;
/// 顺势走的速度衰减（时间常数，毫秒）。
const PREDICT_TAU_MS: f64 = 40.0;
/// 顺势走的最大距离（逻辑点）。
const PREDICT_MAX: f64 = 80.0;
/// 追上真实位置的快慢（时间常数，毫秒）。
const GLIDE_TAU_MS: f64 = 14.0;
/// 差距小于这个值（逻辑点）就直接到位。
const GLIDE_MIN: f64 = 4.0;
/// 停顿后积压的位置会在几毫秒内陆续到达：这段时间里每收到一个都重新算差距，
/// 否则先到的旧位置会让光标多走一段。
const BURST_MS: u64 = 8;
/// 没有新位置时两次移动光标的间隔。
const TICK_MS: u64 = 4;
/// 用多长一段位移估算速度：太短的话，到达时间的抖动会让速度忽大忽小。
const SPEED_SPAN_MS: u64 = 20;
/// 只用最近这么久收到的位置估算速度。
const HISTORY_MS: u64 = 60;

#[derive(Debug, Clone, Copy)]
struct Sample {
    at: u64,
    x: f64,
    y: f64,
}

/// 还没追上的差距，从 `start` 起按指数缩小。
#[derive(Debug, Clone, Copy)]
struct Glide {
    start: u64,
    dx: f64,
    dy: f64,
}

#[derive(Debug, Clone, Default)]
pub struct MoveSmoother {
    display: String,
    /// 最近收到的位置，新的在后。
    samples: VecDeque<Sample>,
    /// 顺势走用的速度（逻辑点 / 毫秒）；`None` 表示不顺势走。
    speed: Option<(f64, f64)>,
    glide: Option<Glide>,
    /// 光标现在的位置，和移到这里的时间。
    shown: (f64, f64),
    shown_at: u64,
}

impl MoveSmoother {
    /// 准确的位置（可靠流上的，或者正按着鼠标按钮）：直接到位，之前的速度和差距作废。
    pub fn snap(&mut self, display: &str, x: f64, y: f64, now_ms: u64) {
        if self.display != display {
            self.display = display.to_owned();
        }
        self.samples.clear();
        self.samples.push_back(Sample { at: now_ms, x, y });
        self.speed = None;
        self.glide = None;
        self.shown = (x, y);
        self.shown_at = now_ms;
    }

    /// 收到数据报里的新位置，返回光标现在应该在的位置。
    /// `tail`：对方停手后会补发位置，可以顺势走。
    pub fn push(&mut self, display: &str, x: f64, y: f64, now_ms: u64, tail: bool) -> (f64, f64) {
        let Some(last) = self.samples.back().copied() else {
            self.snap(display, x, y, now_ms);
            return (x, y);
        };
        // 换了显示器，坐标不连续；对端的数据不可信，不是有限值的也不拿来计算。
        if self.display != display || !(x.is_finite() && y.is_finite()) {
            self.snap(display, x, y, now_ms);
            return (x, y);
        }
        let quiet = now_ms.saturating_sub(last.at);
        let stalled = quiet > STALL_MS || (self.speed.is_some() && quiet >= GAP_MS);
        let burst = self
            .glide
            .is_some_and(|g| now_ms.saturating_sub(g.start) <= BURST_MS);
        if stalled || burst {
            let (dx, dy) = (self.shown.0 - x, self.shown.1 - y);
            // 重新算差距时保留开始时间，陆续到达的位置不会让追赶一直重新开始。
            let start = match self.glide {
                Some(g) if burst => g.start,
                _ => now_ms,
            };
            self.glide = (dx.hypot(dy) > GLIDE_MIN).then_some(Glide { start, dx, dy });
        }

        self.samples.push_back(Sample { at: now_ms, x, y });
        while self
            .samples
            .front()
            .is_some_and(|s| now_ms.saturating_sub(s.at) > HISTORY_MS)
        {
            self.samples.pop_front();
        }
        self.speed = if tail && (last.x, last.y) != (x, y) {
            self.measure_speed()
        } else {
            None
        };
        if stalled || burst {
            // 差距从光标现在的位置算起，这一刻不动，接下来几毫秒内开始追。
            self.shown = match self.glide {
                Some(g) => (x + g.dx, y + g.dy),
                None => (x, y),
            };
            self.shown_at = now_ms;
            return self.shown;
        }
        self.place(now_ms)
    }

    /// 光标现在的位置。
    pub fn position(&self) -> (f64, f64) {
        self.shown
    }

    /// 没有新位置时，下一次该在什么时候调用 [`Self::tick`]；光标不用再动时为 `None`。
    pub fn deadline(&self) -> Option<u64> {
        let last = self.samples.back()?;
        let next = self.shown_at + TICK_MS;
        if self.glide.is_some() {
            return Some(next);
        }
        self.speed?;
        let due = next.max(last.at + GAP_MS);
        (due <= last.at + PREDICT_MS).then_some(due)
    }

    /// 到时间后返回光标应该移到的显示器和位置。
    pub fn tick(&mut self, now_ms: u64) -> Option<(&str, f64, f64)> {
        if self.deadline().is_none_or(|due| now_ms < due) {
            return None;
        }
        let (x, y) = self.place(now_ms);
        Some((&self.display, x, y))
    }

    /// 最近 [`SPEED_SPAN_MS`] 左右的平均速度；手里的位置不够长时不估算。
    fn measure_speed(&self) -> Option<(f64, f64)> {
        let last = self.samples.back()?;
        let from = self
            .samples
            .iter()
            .rev()
            .find(|s| last.at.saturating_sub(s.at) >= SPEED_SPAN_MS)?;
        let dt = (last.at - from.at) as f64;
        let (vx, vy) = ((last.x - from.x) / dt, (last.y - from.y) / dt);
        // 之前收到过坏数据时算不出速度。
        (vx.is_finite() && vy.is_finite()).then_some((vx, vy))
    }

    /// 算出并记下此刻光标的位置：最近收到的位置 + 顺势走的距离 + 还没追上的差距。
    fn place(&mut self, now_ms: u64) -> (f64, f64) {
        let Some(last) = self.samples.back().copied() else {
            return self.shown;
        };
        let (mut x, mut y) = (last.x, last.y);
        let quiet = now_ms.saturating_sub(last.at);
        if let Some((vx, vy)) = self.speed
            && quiet >= GAP_MS
        {
            let t = quiet.min(PREDICT_MS) as f64;
            let reach = PREDICT_TAU_MS * (1.0 - (-t / PREDICT_TAU_MS).exp());
            let far = vx.hypot(vy) * reach;
            let k = if far > PREDICT_MAX {
                reach * PREDICT_MAX / far
            } else {
                reach
            };
            x += vx * k;
            y += vy * k;
        }
        if let Some(g) = self.glide {
            let left = (-(now_ms.saturating_sub(g.start) as f64) / GLIDE_TAU_MS).exp();
            let (dx, dy) = (g.dx * left, g.dy * left);
            if dx.hypot(dy) < 0.5 {
                self.glide = None;
            } else {
                x += dx;
                y += dy;
            }
        }
        self.shown = (x, y);
        self.shown_at = now_ms;
        self.shown
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::Message;
    use crate::throttle::MoveThrottle;

    /// 匀速向右移动到 `until`，每 4 毫秒一个位置，速度 1 点 / 毫秒。
    fn moving(until: u64, tail: bool) -> MoveSmoother {
        let mut s = MoveSmoother::default();
        for t in (0..=until).step_by(4) {
            assert_eq!(s.push("1", t as f64, 0.0, t, tail), (t as f64, 0.0));
        }
        s
    }

    /// 逐毫秒推进到 `to`，返回最后的位置。
    fn run(s: &mut MoveSmoother, from: u64, to: u64) -> f64 {
        for t in from..=to {
            s.tick(t);
        }
        s.shown.0
    }

    #[test]
    fn steady_moves_pass_through_unchanged() {
        // `moving` 里逐个断言过：正常收到时原样使用，不增加延迟。
        let mut s = moving(200, true);
        assert!(s.tick(204).is_none());
        // 到达时间抖动十几毫秒也不受影响。
        assert_eq!(s.push("1", 215.0, 0.0, 215, true), (215.0, 0.0));
    }

    #[test]
    fn keeps_going_during_a_stall_then_stops() {
        let mut s = moving(200, true);
        let at30 = run(&mut s, 201, 230);
        assert!((215.0..=230.0).contains(&at30), "{at30}");
        let end = run(&mut s, 231, 400);
        assert!((at30..=240.0).contains(&end), "{end}");
        assert_eq!(s.deadline(), None);
    }

    #[test]
    fn prediction_distance_is_capped() {
        let mut s = MoveSmoother::default();
        for t in (0..=100).step_by(4) {
            s.push("1", t as f64 * 20.0, 0.0, t, true);
        }
        let end = run(&mut s, 101, 300);
        assert!((end - 2000.0 - PREDICT_MAX).abs() < 0.01, "{end}");
    }

    #[test]
    fn does_not_predict_after_the_hand_stops_or_without_tail() {
        // 收到补发的同一个位置：手停了，不再往前走。
        let mut s = moving(200, true);
        assert_eq!(s.push("1", 200.0, 0.0, 208, true), (200.0, 0.0));
        assert_eq!(s.deadline(), None);
        // 对方是旧版本，不会补发。
        assert_eq!(moving(200, false).deadline(), None);
    }

    #[test]
    fn glides_to_the_real_position_after_a_stall() {
        let mut s = moving(200, false);
        // 停顿 100 毫秒后到达：这一刻不跳，随后很快追上。
        assert_eq!(s.push("1", 300.0, 0.0, 300, false), (200.0, 0.0));
        let mut prev = 200.0;
        for t in 301..=400 {
            s.tick(t);
            assert!(s.shown.0 >= prev && s.shown.0 <= 300.0);
            prev = s.shown.0;
        }
        assert_eq!(prev, 300.0);
        assert_eq!(s.deadline(), None);
    }

    #[test]
    fn backlog_arriving_in_a_burst_does_not_overshoot() {
        let mut s = moving(200, true);
        run(&mut s, 201, 260);
        // 积压的旧位置先到，几毫秒内陆续到最新的。
        for (t, x) in [(260, 204.0), (261, 220.0), (263, 240.0), (265, 265.0)] {
            let (shown, _) = s.push("1", x, 0.0, t, true);
            assert!(shown <= 265.0, "{t}: {shown}");
        }
        s.push("1", 265.0, 0.0, 273, true);
        assert_eq!(run(&mut s, 274, 400), 265.0);
    }

    #[test]
    fn snap_is_exact_and_stops_any_motion() {
        let mut s = moving(200, true);
        run(&mut s, 201, 240);
        s.snap("1", 190.0, 5.0, 240);
        assert_eq!(s.shown, (190.0, 5.0));
        assert_eq!(s.deadline(), None);
    }

    #[test]
    fn display_change_and_bad_numbers_are_not_smoothed() {
        let mut s = moving(200, true);
        assert_eq!(s.push("2", 5.0, 5.0, 300, true), (5.0, 5.0));
        assert_eq!(s.deadline(), None);
        s.push("2", f64::NAN, 5.0, 304, true);
        assert_eq!(s.deadline(), None);
        // 坏数据过后恢复正常，也不会算出坏的速度。
        for t in (308..=340).step_by(4) {
            assert_eq!(s.push("2", t as f64, 6.0, t, true), (t as f64, 6.0));
        }
        s.tick(360);
        assert!(s.shown.0.is_finite());
    }

    /// 来回移动、每次到头停一会儿，和真实的手一样有加速和减速。
    fn hand(t: u64) -> f64 {
        let t = t % 1400;
        let ease = |p: f64| 600.0 * (1.0 - (std::f64::consts::PI * p).cos()) / 2.0;
        match t {
            0..=399 => ease(t as f64 / 400.0),
            400..=699 => 600.0,
            700..=1099 => 600.0 - ease((t - 700) as f64 / 400.0),
            _ => 0.0,
        }
    }

    /// 按 60 Hz 取每帧的光标位置，返回（停住的帧数，相对手的移动最大一次突跳，停手后的最大偏差）。
    fn simulate(smooth: bool) -> (usize, f64, f64) {
        let mut throttle = MoveThrottle::new(4).with_tail(true);
        let mut s = MoveSmoother::default();
        let mut wire: VecDeque<(u64, f64)> = VecDeque::new();
        let (mut shown, mut sent, mut free) = (0.0, f64::NAN, 0);
        let (mut frozen, mut jump, mut rest) = (0, 0f64, 0f64);
        let (mut frame, mut frame_hand) = (0.0, 0.0);
        for t in 0..28_000u64 {
            // 停顿的长度和频率照着实测的 Wi‑Fi：每秒左右一次，多数 30 毫秒上下，偶尔上百。
            if t % 970 == 300 {
                free = t + [28, 33, 61, 30, 40, 117, 26, 76][(t / 970 % 8) as usize];
            }
            let mut out = vec![];
            if throttle.deadline().is_some_and(|d| t >= d) {
                out.extend(throttle.flush(t));
            }
            if hand(t) != sent {
                sent = hand(t);
                out.extend(throttle.push(
                    Message::MouseMove {
                        session: 1,
                        display: "1".into(),
                        x: sent,
                        y: 0.0,
                    },
                    t,
                ));
            }
            for m in out {
                if let Message::MouseMove { x, .. } = m {
                    // 路上 3～6 毫秒；停顿期间发的都等到停顿结束。
                    wire.push_back(((t + 3 + t * 7 % 4).max(free), x));
                }
            }
            let mut newest = None;
            while wire.front().is_some_and(|(at, _)| *at <= t) {
                newest = wire.pop_front().map(|(_, x)| x);
            }
            if let Some(x) = newest {
                shown = if smooth {
                    s.push("1", x, 0.0, t, true).0
                } else {
                    x
                };
            } else if smooth && let Some((_, x, _)) = s.tick(t) {
                shown = x;
            }
            if t % 16 == 0 {
                let moved = (hand(t) - frame_hand).abs();
                if moved > 3.0 && (shown - frame).abs() < 0.5 {
                    frozen += 1;
                }
                jump = jump.max((shown - frame).abs() - moved);
                (frame, frame_hand) = (shown, hand(t));
                // 手停下 150 毫秒以后，光标必须正好停在那里。
                if (550..700).contains(&(t % 1400)) || t % 1400 >= 1250 {
                    rest = rest.max((shown - hand(t)).abs());
                }
            }
        }
        (frozen, jump, rest)
    }

    #[test]
    fn stalls_like_real_wifi_freeze_and_jump_much_less() {
        let (frozen0, jump0, rest0) = simulate(false);
        let (frozen, jump, rest) = simulate(true);
        println!(
            "停住 {frozen0} → {frozen} 帧，突跳 {jump0:.0} → {jump:.0}，停手偏差 {rest0} → {rest}"
        );
        assert!(frozen * 3 <= frozen0, "停住的帧 {frozen0} → {frozen}");
        assert!(jump * 2.0 <= jump0, "突跳 {jump0} → {jump}");
        assert_eq!(rest, 0.0);
    }
}
