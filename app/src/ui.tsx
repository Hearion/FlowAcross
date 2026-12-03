// 界面共用的小组件与工具。

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactElement, type ReactNode, type RefObject } from "react";
import { RadioGroup, Select as RadixSelect, Switch, Tooltip } from "radix-ui";
import logoUrl from "./assets/logo.png";
import { isEn, t } from "./i18n";
import type { DeviceView, Display, Os } from "./types";

export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);

/** 设备的连接状态文字，侧栏和布局图共用（"键鼠在此 / 控制中"由各处自己显示）。 */
export function statusText(d: DeviceView): string {
  if (d.status === "local") return t("本机", "This computer");
  if (d.paused) return t("已暂停", "Paused");
  if (d.status === "connected") return d.remote_paused ? t("对方已暂停", "Paused remotely") : d.locked ? t("已锁屏", "Locked") : t("在线", "Connected");
  if (d.status === "connecting") return t("连接中", "Connecting");
  return d.manual ? t("已断开", "Disconnected") : t("离线", "Offline");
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
    return w === Math.round(d.rect.width) ? looks : t(`${looks}，原生 ${size(w, h)}`, `${looks}, native ${size(w, h)}`);
  }
  const [w, h] = d.native ?? [d.rect.width * d.scale, d.rect.height * d.scale];
  const pct = Math.round(d.scale * 100);
  return detailed ? t(`${size(w, h)}，缩放 ${pct}%`, `${size(w, h)}, scaled ${pct}%`) : t(`${size(w, h)}（${pct}%）`, `${size(w, h)} (${pct}%)`);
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
    <path d="M8.75 5.25H7.5A2.25 2.25 0 0 0 5.25 7.5v10.75A2.25 2.25 0 0 0 7.5 20.5h9a2.25 2.25 0 0 0 2.25-2.25V7.5a2.25 2.25 0 0 0-2.25-2.25h-1.25" />
    <rect x="8.75" y="3.25" width="6.5" height="4" rx="1.5" />
    <path d="M9 12h6M9 15.75h3.5" />
  </Line>
);

/** 跨屏边缘提示：一块屏幕，光标朝着发亮的那条边走。 */
export const EdgeIcon = () => (
  <Line>
    <rect x="2.75" y="5.25" width="18.5" height="13.5" rx="2.5" />
    <path d="M17.5 8.75v6.5" />
    <path d="M6.75 12h6.5M10.75 9.5l2.5 2.5-2.5 2.5" />
  </Line>
);

/** 线条画的鼠标指针，和其他设置项的图标一个画法。 */
export const PointerIcon = () => (
  <Line>
    <path d="M5.25 4.5l5.1 14.1 2.3-5.75 5.85-2.2z" />
    <path d="M13.5 13.75l4.75 4.75" />
  </Line>
);

/** 导航栏四个页面的图标。 */
export const LayoutIcon = ({ size = 18 }: { size?: number }) => (
  <Line size={size} width={1.7}>
    <rect x="2.75" y="5.75" width="10.5" height="12.5" rx="2.25" />
    <rect x="15.75" y="9.25" width="5.5" height="9" rx="1.75" />
  </Line>
);

export const TransfersIcon = () => (
  <Line size={18} width={1.7}>
    <path d="M7.75 19.25V5M4.25 8.5l3.5-3.5 3.5 3.5" />
    <path d="M16.25 4.75V19M12.75 15.5l3.5 3.5 3.5-3.5" />
  </Line>
);

export const KeyboardIcon = () => (
  <Line size={18} width={1.7}>
    <rect x="2.75" y="6.25" width="18.5" height="11.5" rx="2.5" />
    <path d="M6.75 10.25h.01M10.25 10.25h.01M13.75 10.25h.01M17.25 10.25h.01M8.5 14h7" />
  </Line>
);

export const SettingsIcon = () => (
  <Line size={18} width={1.7}>
    <path d="M10.45 5.28l.18-2.43a9.25 9.25 0 0 1 2.74 0l.18 2.43a6.9 6.9 0 0 1 2.11.87L17.5 4.56a9.25 9.25 0 0 1 1.94 1.94l-1.59 1.84a6.9 6.9 0 0 1 .87 2.11l2.43.18a9.25 9.25 0 0 1 0 2.74l-2.43.18a6.9 6.9 0 0 1-.87 2.11l1.59 1.84a9.25 9.25 0 0 1-1.94 1.94l-1.84-1.59a6.9 6.9 0 0 1-2.11.87l-.18 2.43a9.25 9.25 0 0 1-2.74 0l-.18-2.43a6.9 6.9 0 0 1-2.11-.87L6.5 19.44a9.25 9.25 0 0 1-1.94-1.94l1.59-1.84a6.9 6.9 0 0 1-.87-2.11l-2.43-.18a9.25 9.25 0 0 1 0-2.74l2.43-.18a6.9 6.9 0 0 1 .87-2.11L4.56 6.5A9.25 9.25 0 0 1 6.5 4.56l1.84 1.59a6.9 6.9 0 0 1 2.11-.87z" />
    <circle cx="12" cy="12" r="2.9" />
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
  /** 菜单里写在选项下面的一行说明。 */
  desc?: string;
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
  prefix,
}: {
  value: T;
  options: SelectOption<T>[];
  onChange: (v: T) => void;
  label?: string;
  labelledBy?: string;
  id?: string;
  style?: CSSProperties;
  /** 写在按钮上、选中项前面的小字（按钮旁边没有地方放标题时用）。 */
  prefix?: string;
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
        {prefix && <span className="fa-select-prefix">{prefix}</span>}
        <RadixSelect.Value placeholder={t("未选择", "Not selected")}>{options.find((o) => o.value === value)?.label}</RadixSelect.Value>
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
                <RadixSelect.Item key={o.value} value={o.value} textValue={o.hold ?? o.label} className={`fa-select-menu-item ${o.desc ? "with-desc" : ""}`}>
                  <RadixSelect.ItemText>
                    {o.hold ? (
                      <span className="fa-select-option-key">
                        {isEn() ? "Hold" : "按住"} <kbd>{o.hold}</kbd>
                      </span>
                    ) : (
                      o.label
                    )}
                  </RadixSelect.ItemText>
                  {o.desc && <small>{o.desc}</small>}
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
