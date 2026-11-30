// 界面共用的小组件与工具。

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactElement, type ReactNode, type RefObject } from "react";
import { RadioGroup, Select as RadixSelect, Switch, Tooltip } from "radix-ui";
import logoUrl from "./assets/logo.png";
import type { DeviceView, Display, Os } from "./types";

export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);

/** 设备的连接状态文字，侧栏和布局图共用（"键鼠在此 / 控制中"由各处自己显示）。 */
export function statusText(d: DeviceView): string {
  if (d.status === "local") return "本机";
  if (d.paused) return "已暂停";
  if (d.status === "connected") return d.remote_paused ? "对方已暂停" : d.locked ? "已锁屏" : "在线";
  if (d.status === "connecting") return "连接中";
  return d.manual ? "已断开" : "离线";
}

/** 延迟的写法：不到 1 毫秒写成「<1 ms」。 */
export function latencyText(ms: number): string {
  return ms < 1 ? "<1 ms" : `${ms} ms`;
}

const size = (w: number, h: number) => `${Math.round(w)}×${Math.round(h)}`;

/**
 * 按各系统设置里的习惯描述分辨率：
 * - macOS：显示"看起来像"的分辨率（逻辑尺寸，如 2560×1440），详细模式附上面板原生分辨率；
 * - Windows 等：显示物理分辨率和缩放比例（如 3840×2160（150%），详细模式写成「缩放 150%」）。
 */
export function resolution(d: Display, os: Os, detailed = false): string {
  if (os === "MacOs") {
    const looks = size(d.rect.width, d.rect.height);
    if (!detailed || !d.native) return looks;
    const [w, h] = d.native;
    return w === Math.round(d.rect.width) ? looks : `${looks}，原生 ${size(w, h)}`;
  }
  const [w, h] = d.native ?? [d.rect.width * d.scale, d.rect.height * d.scale];
  const pct = Math.round(d.scale * 100);
  return detailed ? `${size(w, h)}，缩放 ${pct}%` : `${size(w, h)}（${pct}%）`;
}

// ==================== 动效 ====================

export const EASE = "cubic-bezier(.16, 1, .3, 1)";

const reducedMotion = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-reduced-motion: reduce)");

/** 用 Web Animations 播一段一次性的动效；系统开着「减少动态效果」时不播。 */
export function motion(el: Element | null | undefined, frames: Keyframe[], duration: number, easing: string = EASE): Animation | null {
  if (!el || reducedMotion?.matches) return null;
  return el.animate(frames, { duration, easing });
}

/** `value` 变了（不含第一次显示）就在 `ref` 上播一段动效。 */
export function useChangeMotion(ref: RefObject<Element | null>, value: unknown, frames: Keyframe[], duration: number) {
  const last = useRef(value);
  useLayoutEffect(() => {
    if (last.current === value) return;
    last.current = value;
    motion(ref.current, frames, duration);
  });
}

/**
 * 页面切换：`value` 在 `order` 里往后走时内容从右边滑进来，往前走时从左边。
 * `distance`：滑动的像素数。
 */
export function usePageMotion(ref: RefObject<Element | null>, value: string, order: readonly string[], distance: number, duration: number) {
  const last = useRef(value);
  useLayoutEffect(() => {
    if (last.current === value) return;
    const direction = Math.sign(order.indexOf(value) - order.indexOf(last.current)) || 1;
    last.current = value;
    motion(ref.current, [{ opacity: 0.55, transform: `translateX(${direction * distance}px)` }, { opacity: 1, transform: "none" }], duration);
  });
}

const SettledContext = createContext<{ current: boolean }>({ current: true });

/** 包住一个页面：页面刚显示时里面的 `Appear` 不播动效，之后才出现的才播。 */
export function Settled({ children }: { children: ReactNode }) {
  const settled = useRef(false);
  useEffect(() => {
    settled.current = true;
  }, []);
  return <SettledContext.Provider value={settled}>{children}</SettledContext.Provider>;
}

/** 页面已经显示之后才出现的内容（提示条、新的一行传输），出现时播一下进入动效。 */
export function Appear({
  as: Tag = "div",
  motion: name,
  ...props
}: { as?: "div" | "span"; motion: "down" | "up" | "row" | "pop" } & HTMLAttributes<HTMLElement>) {
  const settled = useContext(SettledContext);
  const [animate] = useState(() => settled.current);
  return <Tag {...props} data-appear={animate ? name : undefined} />;
}

// ==================== 图标 ====================

/** 线条图标的统一外壳：24 网格、1.8 线宽、圆头圆角。 */
function Line({ size = 16, width = 1.8, children }: { size?: number; width?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function ComputerIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M9 20h6M12 16v4" strokeLinecap="round" />
    </svg>
  );
}

const APPLE_PATH =
  "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701";
const WINDOWS_PATH = "M3 3h8.4v8.4H3zM12.6 3H21v8.4h-8.4zM3 12.6h8.4V21H3zM12.6 12.6H21V21h-8.4z";

/** 设备的系统标识：macOS 用苹果标志，Windows 用视窗标志，其他系统用通用电脑图标。单色，跟随文字颜色。 */
export function OsIcon({ os, size = 16, className }: { os: Os; size?: number; className?: string }) {
  if (os === "MacOs" || os === "Windows") {
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d={os === "MacOs" ? APPLE_PATH : WINDOWS_PATH} fill="currentColor" />
      </svg>
    );
  }
  return <ComputerIcon size={size} className={className} />;
}

/** 设备图标：一个小方块，里面是系统标志。`nearby`：还没配对的电脑，用紫色区分。 */
export function DeviceIcon({ os, nearby }: { os: Os; nearby?: boolean }) {
  return (
    <span className={`fa-device-icon ${nearby ? "nearby" : ""}`}>
      <OsIcon os={os} size={16} />
    </span>
  );
}

export function CursorIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M5 3l14 7.5-6.2 1.6L10 18.5z" />
    </svg>
  );
}

export const LockIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

export const PauseIcon = () => (
  <Line size={14} width={2.2}>
    <path d="M9 6v12M15 6v12" />
  </Line>
);

export const PlayIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M8 5l11 7-11 7z" />
  </svg>
);

export const PlusIcon = () => (
  <Line size={14} width={2.2}>
    <path d="M12 5v14M5 12h14" />
  </Line>
);

export const ChevronRightIcon = () => (
  <Line size={13}>
    <path d="m9 6 6 6-6 6" />
  </Line>
);

export const ChevronDownIcon = () => (
  <Line size={14}>
    <path d="m6 9 6 6 6-6" />
  </Line>
);

export const WarnIcon = () => (
  <Line size={15} width={1.9}>
    <path d="M12 4.5l8.5 14.5h-17z" />
    <path d="M12 10.5v3.5M12 16.8v.2" />
  </Line>
);

export const CheckIcon = ({ size = 12 }: { size?: number }) => (
  <Line size={size} width={2.8}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Line>
);

/** 接收（向下箭头落到底线）/ 发送（向上箭头离开底线）。 */
export const TransferIcon = ({ incoming }: { incoming: boolean }) => (
  <Line size={14} width={1.9}>
    {incoming ? <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" /> : <path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14" />}
  </Line>
);

export const CloseIcon = () => (
  <Line size={14} width={2}>
    <path d="M7 7l10 10M17 7L7 17" />
  </Line>
);

export const FolderIcon = () => (
  <Line size={14}>
    <path d="M3.5 7.5c0-1.1.9-2 2-2h3.8l2 2.2h7.2c1.1 0 2 .9 2 2v7.8c0 1.1-.9 2-2 2h-13c-1.1 0-2-.9-2-2z" />
  </Line>
);

export const InfoIcon = () => (
  <Line size={15} width={1.9}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 7.8v.2" />
  </Line>
);

export const WakeIcon = () => (
  <Line size={14} width={1.9}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Line>
);

export const ShieldIcon = () => (
  <Line size={15}>
    <path d="M12 3.5l7 2.8v5.2c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6.3z" />
    <path d="M9 12l2.2 2.2L15.5 10" />
  </Line>
);

export const ClipboardIcon = () => (
  <Line>
    <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
    <rect x="9" y="3" width="6" height="4" rx="1.5" />
    <path d="M9 12h6m-6 4h4" />
  </Line>
);

export const EdgeIcon = () => (
  <Line>
    <path d="M12 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h7m4-12v10m3-8 2-2m-2 8 2 2m-2-5h3" />
  </Line>
);

/** 导航栏四个页面的图标。 */
export const LayoutIcon = ({ size = 18 }: { size?: number }) => (
  <Line size={size}>
    <rect x="2.5" y="4.5" width="9" height="11" rx="2" />
    <rect x="13.5" y="6.5" width="8" height="9" rx="2" />
    <path d="M5.5 19.5h3M16 19.5h3" />
  </Line>
);

export const TransfersIcon = () => (
  <Line size={18}>
    <path d="M7 16V4m0 0L3.5 7.5M7 4l3.5 3.5" />
    <path d="M17 8v12m0 0l3.5-3.5M17 20l-3.5-3.5" />
  </Line>
);

export const KeyboardIcon = () => (
  <Line size={18}>
    <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
    <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14.5h9" />
  </Line>
);

export const SettingsIcon = () => (
  <Line size={18}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
  </Line>
);

export function Logo({ size = 26 }: { size?: number }) {
  return <img className="fa-logo" src={logoUrl} width={size} height={size} alt="" draggable={false} />;
}

// ==================== 控件（Radix 组件 + 流界的样式） ====================

/** 一个键帽。 */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="fa-kbd">{children}</kbd>;
}

/** 「正在查找」的小圆点，出现时向外扩两圈。 */
export function Radar() {
  return (
    <span className="fa-radar" aria-hidden="true">
      <span />
      <span />
    </span>
  );
}

/**
 * 悬停提示：包住一个元素，鼠标停一会儿就在它上方显示 `text`。没有 `text` 时只是原样渲染里面的元素。
 * 外层要有 `Tooltip.Provider`（在 App 里）。
 */
export function Tip({ text, children }: { text?: string | null; children: ReactElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      {text && (
        <Tooltip.Portal>
          <Tooltip.Content className="fa-tooltip" sideOffset={6} collisionPadding={12}>
            {text}
          </Tooltip.Content>
        </Tooltip.Portal>
      )}
    </Tooltip.Root>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <Switch.Root checked={checked} onCheckedChange={onChange} aria-label={label} disabled={disabled} className={`fa-toggle ${checked ? "on" : ""}`}>
      <Switch.Thumb className="fa-toggle-knob" />
    </Switch.Root>
  );
}

/** 分段选择：选中的那一格下面有一块底，换选项时滑过去。 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = root.current;
    const mark = indicator.current;
    if (!el || !mark) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>('[data-state="checked"]');
      if (!on) {
        delete el.dataset.hasIndicator;
        return;
      }
      Object.assign(mark.style, { transform: `translate(${on.offsetLeft}px, ${on.offsetTop}px)`, width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px` });
      el.dataset.hasIndicator = "";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [value, options.length]);

  // 第一次摆好位置之后才开过渡，否则刚显示时那块底会从左上角滑过来。
  useEffect(() => {
    if (root.current) root.current.dataset.animated = "";
  }, []);

  return (
    <RadioGroup.Root ref={root} className="fa-segments" aria-label={label} orientation="horizontal" value={value} onValueChange={(v) => onChange(v as T)}>
      <span ref={indicator} className="fa-radio-indicator" aria-hidden="true" />
      {options.map((o) => (
        <RadioGroup.Item key={o.value} value={o.value} className="fa-radio-segment">
          {o.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** 给了就把选项写成「按住 <键帽>」。 */
  hold?: string;
}

/** 下拉选择。菜单贴着按钮的右边展开，下面放不下就朝上。 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  labelledBy,
  id,
  style,
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (v: T) => void;
  label?: string;
  labelledBy?: string;
  id?: string;
  style?: CSSProperties;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <RadixSelect.Root
      value={value}
      onValueChange={(v) => {
        onChange(v as T);
        motion(
          trigger.current,
          [
            { backgroundColor: "var(--fa-accent-soft)", borderColor: "var(--fa-accent)" },
            { backgroundColor: "var(--fa-surface)", borderColor: "var(--fa-line-strong)" },
          ],
          235,
        );
      }}
    >
      <RadixSelect.Trigger ref={trigger} id={id} className="fa-select-trigger" style={style} aria-label={label} aria-labelledby={labelledBy}>
        <RadixSelect.Value placeholder="未选择">{options.find((o) => o.value === value)?.label}</RadixSelect.Value>
        <RadixSelect.Icon className="fa-select-chevron">
          <ChevronDownIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content className="fa-select-menu" position="popper" align="end" sideOffset={7} collisionPadding={12} aria-label={label}>
          <RadixSelect.Viewport className="fa-select-menu-items">
            {options
              // Radix 不接受空字符串当选项的值。
              .filter((o) => o.value !== "")
              .map((o) => (
                <RadixSelect.Item key={o.value} value={o.value} textValue={o.hold ?? o.label} className="fa-select-menu-item">
                  <RadixSelect.ItemText>
                    {o.hold ? (
                      <span className="fa-select-option-key">
                        按住 <kbd>{o.hold}</kbd>
                      </span>
                    ) : (
                      o.label
                    )}
                  </RadixSelect.ItemText>
                  <RadixSelect.ItemIndicator className="fa-select-check">
                    <CheckIcon size={15} />
                  </RadixSelect.ItemIndicator>
                </RadixSelect.Item>
              ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
