import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { t } from "./i18n";
import type { DeviceView, Display, EdgeMapping, Layout } from "./types";
import { CursorIcon, LayoutIcon, OsIcon, Select, Tip, motion, resolution, statusText } from "./ui";

interface Props {
  layout: Layout;
  devices: DeviceView[];
  selected: string;
  onSelect: (device: string) => void;
  /** 拖动结束。位移与吸附距离的单位都是布局空间逻辑点。 */
  onDrop: (device: string, dx: number, dy: number, snap: number) => void;
  /** 底部预留的像素高度（给空状态提示等浮层留位置，屏幕不会被盖住）。 */
  reserveBottom?: number;
  /** 尺寸不同的屏幕怎么跨过去。右上角可以选，点接缝是换成另一种。 */
  mapping: EdgeMapping;
  onMapping: (mapping: EdgeMapping) => void;
  /** 开着「屏幕角落防误触」：屏幕角上那一小段不触发跨屏。 */
  cornerGuard: boolean;
  /** 浮在画布上的内容（只有本机时的引导）。 */
  children?: ReactNode;
}

interface Drag {
  device: string;
  pointerId: number;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  /**
   * 已经松手、在等引擎把新布局推回来：这期间屏幕停在松手的位置，新布局到了再滑到吸附后的位置。
   * 记下松手时的布局，布局一变就不再按住。
   */
  released?: Layout;
}

/** 两台不同设备的屏幕相贴的一段边：鼠标可以从这里跨过去。布局空间坐标。 */
interface Link {
  key: string;
  /** 相贴的两台设备。 */
  devices: [string, string];
  vertical: boolean;
  x: number;
  y: number;
  length: number;
}

const PADDING = 30;
/** 屏幕之间留出的缝（像素，每边一半），接缝就画在缝里。 */
const GAP = 14;
/** 接缝可点范围的粗细（像素），与 styles.css 的 .fa-seam-v / .fa-seam-h 一致。 */
const SEAM = 24;
const SNAP_PX = 16;
const MAX_SCALE = 0.22;
/** 与 flow-core 的 ADJACENCY_TOLERANCE 保持一致。 */
const TOUCH = 1;
/** 与 flow-core 的 CORNER_DEADZONE 保持一致：开着角落防误触时，屏幕角上这么长的一段不触发跨屏。 */
const CORNER = 48;

export const MAPPINGS: { value: EdgeMapping; label: string; desc: string }[] = [
  { value: "Continuous", label: t("严格对齐", "Aligned"), desc: t("只能从两块屏幕相贴的部分穿过", "Cross only where the two screens touch") },
  { value: "Proportional", label: t("按比例", "Proportional"), desc: t("整条边都能穿过，按比例对应", "Cross anywhere along the edge, mapped proportionally") },
];

function bounds(displays: Display[]) {
  const xs = displays.flatMap((d) => [d.rect.x, d.rect.x + d.rect.width]);
  const ys = displays.flatMap((d) => [d.rect.y, d.rect.y + d.rect.height]);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}

function overlap(a0: number, a1: number, b0: number, b1: number) {
  return [Math.max(a0, b0), Math.min(a1, b1)] as const;
}

function findLinks(displays: Display[]): Link[] {
  const out: Link[] = [];
  for (let i = 0; i < displays.length; i++) {
    for (let j = i + 1; j < displays.length; j++) {
      const a = displays[i].rect;
      const b = displays[j].rect;
      if (displays[i].id.device === displays[j].id.device) continue;
      const key = `${i}-${j}`;
      const devices: [string, string] = [displays[i].id.device, displays[j].id.device];
      for (const [l, r] of [
        [a, b],
        [b, a],
      ]) {
        if (Math.abs(l.x + l.width - r.x) <= TOUCH) {
          const [y0, y1] = overlap(l.y, l.y + l.height, r.y, r.y + r.height);
          if (y1 > y0) out.push({ key: `${key}v${out.length}`, devices, vertical: true, x: r.x, y: y0, length: y1 - y0 });
        }
        if (Math.abs(l.y + l.height - r.y) <= TOUCH) {
          const [x0, x1] = overlap(l.x, l.x + l.width, r.x, r.x + r.width);
          if (x1 > x0) out.push({ key: `${key}h${out.length}`, devices, vertical: false, x: x0, y: r.y, length: x1 - x0 });
        }
      }
    }
  }
  return out;
}

/** 每台设备选一块"主"屏幕来显示设备名：面积最大的那块。 */
function leadDisplays(displays: Display[]): Set<Display> {
  const best = new Map<string, Display>();
  for (const d of displays) {
    const cur = best.get(d.id.device);
    if (!cur || d.rect.width * d.rect.height > cur.rect.width * cur.rect.height) best.set(d.id.device, d);
  }
  return new Set(best.values());
}

export function LayoutMap({ layout, devices, selected, onSelect, onDrop, reserveBottom = 0, mapping, onMapping, cornerGuard, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [drag, setDrag] = useState<Drag | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 布局空间 → 画布像素。拖动期间布局不变，比例也不变，不会抖动。
  const view = useMemo(() => {
    if (layout.displays.length === 0) return { s: 1, ox: 0, oy: 0 };
    const b = bounds(layout.displays);
    const h = size.h - reserveBottom;
    const s = Math.max(0.005, Math.min((size.w - PADDING * 2) / b.w, (h - PADDING * 2) / b.h, MAX_SCALE));
    return { s, ox: (size.w - b.w * s) / 2 - b.x * s, oy: (h - b.h * s) / 2 - b.y * s };
  }, [layout, size, reserveBottom]);

  // 只蹭到一个角的不算接缝：开着角落防误触时那一小段本来就跨不过去，画出来只是一截碎线。
  const links = useMemo(() => findLinks(layout.displays).filter((l) => !cornerGuard || l.length > CORNER), [layout, cornerGuard]);
  /** 没有和别的电脑相贴的设备：键鼠跨不到它那里，也从它那里跨不出来。 */
  const linked = useMemo(() => new Set(links.flatMap((l) => l.devices)), [links]);
  const mappingLabel = MAPPINGS.find((m) => m.value === mapping)?.label ?? "";
  const toggleMapping = () => onMapping(mapping === "Continuous" ? "Proportional" : "Continuous");
  const leads = useMemo(() => leadDisplays(layout.displays), [layout]);
  const deviceCount = useMemo(() => new Set(layout.displays.map((d) => d.id.device)).size, [layout]);
  const leadsOf = useMemo(() => new Set(layout.displays.map((d) => d.id.device)), [layout]);
  const deviceById = new Map(devices.map((d) => [d.id, d]));

  // 松手后新布局到了，或者等了一会儿也没变（没挪动、引擎没接受）：不再按住。
  const held = drag && (!drag.released || drag.released === layout) ? drag : null;
  useEffect(() => {
    if (!drag?.released) return;
    if (drag.released !== layout) {
      setDrag(null);
      return;
    }
    const timer = window.setTimeout(() => setDrag(null), 600);
    return () => window.clearTimeout(timer);
  }, [drag, layout]);

  /** 每块屏幕在画布上的位置和大小（像素），含拖动中的位移。 */
  // 先把每条边取整，再往里各收半条缝：相贴的两块屏幕之间正好是 GAP，接缝落在正中间。
  const edgeX = (x: number) => Math.round(view.ox + x * view.s);
  const edgeY = (y: number) => Math.round(view.oy + y * view.s);
  const boxes = layout.displays.map((d) => {
    const moving = held?.device === d.id.device;
    const x = edgeX(d.rect.x);
    const y = edgeY(d.rect.y);
    return {
      key: `${d.id.device}/${d.id.local}`,
      x: x + GAP / 2 + (moving ? held.dx : 0),
      y: y + GAP / 2 + (moving ? held.dy : 0),
      w: Math.max(20, edgeX(d.rect.x + d.rect.width) - x - GAP),
      h: Math.max(20, edgeY(d.rect.y + d.rect.height) - y - GAP),
    };
  });

  // 屏幕换了位置（松手吸附、别的电脑改了布局、用方向键挪动）时，从原来的地方滑过去；接缝跟着淡入。
  // 正在拖的时候和窗口大小变化时不播。
  const last = useRef({ boxes, size, active: undefined as string | undefined });
  const activeDevice = devices.find((d) => d.has_input)?.id;
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = { boxes, size, active: activeDevice };
    const el = ref.current;
    if (!el) return;

    if (prev.active !== activeDevice) {
      const screen = el.querySelector(".fa-screen.active-input");
      motion(screen, [{ backgroundColor: "var(--fa-accent-soft)" }, { backgroundColor: "var(--fa-screen-bg-active)" }], 310);
      motion(screen?.querySelector(".fa-display-state"), [{ opacity: 0.4, transform: "translateX(4px)" }, { opacity: 1, transform: "none" }], 220);
    }

    if (prev.size !== size || (held && !held.released)) return;
    const before = new Map(prev.boxes.map((b) => [b.key, b]));
    let moved = false;
    for (const b of boxes) {
      const a = before.get(b.key);
      if (!a || (a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h)) continue;
      moved = true;
      const animation = motion(
        el.querySelector(`[data-screen-id="${CSS.escape(b.key)}"]`),
        [
          { transform: `translate(${a.x - b.x}px, ${a.y - b.y}px) scale(${a.w / b.w}, ${a.h / b.h})`, transformOrigin: "top left" },
          { transform: "none", transformOrigin: "top left" },
        ],
        285,
      );
      if (animation) animation.id = "screen-settle";
    }
    if (moved) for (const seam of el.querySelectorAll(".fa-seam")) motion(seam, [{ opacity: 0.2 }, { opacity: 0.42, offset: 0.45 }, { opacity: 1 }], 235);
  });

  const onPointerDown = (e: PointerEvent, device: string) => {
    if (e.button !== 0 || !e.isPrimary) return;
    // 上一次的滑动还没播完就又抓起来：直接落到位，免得和拖动的位移叠在一起。
    for (const screen of ref.current?.querySelectorAll(".fa-screen") ?? []) {
      for (const animation of screen.getAnimations()) if (animation.id === "screen-settle") animation.finish();
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ device, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0 });
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!drag || drag.released || e.pointerId !== drag.pointerId) return;
    setDrag({ ...drag, dx: e.clientX - drag.startX, dy: e.clientY - drag.startY });
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!drag || drag.released || e.pointerId !== drag.pointerId) return;
    const moved = Math.abs(drag.dx) + Math.abs(drag.dy) > 4;
    if (!moved) {
      setDrag(null);
      return;
    }
    // 吸附距离按布局图上的像素算（约 16 像素），不受缩放影响；屏幕间显示的缝隙也算进去。
    onDrop(drag.device, drag.dx / view.s, drag.dy / view.s, (SNAP_PX + GAP) / view.s);
    setDrag({ ...drag, released: layout });
  };
  const onCancel = () => setDrag((d) => (d && !d.released ? null : d));

  // 方向键挪动聚焦的那台设备（按住 Shift 挪得更多），不吸附。
  const onKeyDown = (e: KeyboardEvent, device: string) => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!direction) return;
    e.preventDefault();
    const step = Math.round((e.shiftKey ? 18 : 6) / view.s);
    onDrop(device, step * direction[0], step * direction[1], 0);
  };

  const apart = deviceCount > 1 ? devices.filter((d) => leadsOf.has(d.id) && !linked.has(d.id)).map((d) => d.name) : [];
  const dragging = !!held && Math.abs(held.dx) + Math.abs(held.dy) > 4;

  return (
    <section className="fa-map" aria-label={t("显示器布局", "Display layout")}>
      <div className="fa-map-header">
        <div>
          <h2>
            <LayoutIcon /> {t("显示器编排", "Display arrangement")}
          </h2>
          <span>
            {t(
              `${deviceCount} 台设备 · ${layout.displays.length} 块屏幕`,
              `${deviceCount} device${deviceCount === 1 ? "" : "s"} · ${layout.displays.length} screen${layout.displays.length === 1 ? "" : "s"}`,
            )}
          </span>
        </div>
        <Select label={t("尺寸不同的屏幕怎么跨过去", "How to cross between screens of different sizes")} prefix={t("跨边方式", "Edge mapping")} value={mapping} options={MAPPINGS} onChange={onMapping} />
      </div>

      <div className={`fa-canvas-grid ${dragging ? "dragging" : ""}`}>
        <div className="fa-canvas-area" ref={ref} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onCancel} onLostPointerCapture={onCancel}>
          {layout.displays.map((d, i) => {
            const dev = deviceById.get(d.id.device);
            const box = boxes[i];
            const moving = dragging && held?.device === d.id.device;
            const lead = leads.has(d);
            const active = !!dev?.has_input && lead;
            const offline = !dev || dev.status === "offline";
            const state = dev ? statusText(dev) : t("离线", "Offline");
            const online = !!dev && dev.status === "connected" && !dev.paused && !dev.remote_paused && !dev.locked;
            const isolated = deviceCount > 1 && !linked.has(d.id.device);
            const cls = [
              "fa-screen",
              active ? "active-input" : "",
              selected === d.id.device ? "selected" : "",
              offline ? "offline" : "",
              moving ? "is-dragging" : "",
              box.w < 138 || box.h < 75 ? "compact" : "",
              box.w < 64 || box.h < 52 ? "small" : "",
            ].join(" ");
            const spec = resolution(d, dev?.os ?? "Other");
            return (
              <Tip key={box.key} text={
                  moving
                    ? undefined
                    : `${dev?.name ?? ""} · ${d.name} · ${spec}${isolated ? t("。没有和其他电脑的屏幕相贴，键鼠跨不过来", ". Not touching any other computer's screen, so the keyboard and mouse can't cross to it") : ""}`
                }><button
                type="button"
                data-screen-id={box.key}
                className={cls}
                style={{
                  left: box.x - (moving ? held.dx : 0),
                  top: box.y - (moving ? held.dy : 0),
                  width: box.w,
                  height: box.h,
                  transform: moving ? `translate(${held.dx}px, ${held.dy}px)` : undefined,
                }}
                aria-pressed={selected === d.id.device}
                aria-label={`${dev?.name ?? ""} · ${d.name}${active ? t("，键鼠在此", ", keyboard & mouse here") : t(`，${state}`, `, ${state}`)}`}
               
                onPointerDown={(e) => onPointerDown(e, d.id.device)}
                onClick={() => onSelect(d.id.device)}
                onKeyDown={(e) => onKeyDown(e, d.id.device)}
              >
                <span className="fa-screen-spec">{d.name}</span>
                <span className="fa-display-identity">
                  {dev && (
                    <span className="fa-display-icon">
                      <OsIcon os={dev.os} size={16} />
                    </span>
                  )}
                  <span className="fa-display-name">{lead ? dev?.name : t("扩展屏", "Extended display")}</span>
                </span>
                <span className="fa-display-meta">{spec}</span>
                {/* 这是设备级的标记：只知道键鼠在哪台电脑，不知道光标在它的哪块屏幕上，所以只标在主屏幕上。 */}
                {active ? (
                  <span className="fa-display-state">
                    <CursorIcon size={11} /> <span>{t("键鼠在此", "Keyboard & mouse here")}</span>
                  </span>
                ) : (
                  lead &&
                  dev &&
                  (dev.status !== "local" && !online ? (
                    <span className={`fa-display-state ${offline && dev.manual ? "attention" : "neutral"}`}>{state}</span>
                  ) : (
                    isolated && <span className="fa-display-state attention">{t("未相贴", "Not touching")}</span>
                  ))
                )}
              </button></Tip>
            );
          })}

          {links.map((l) => {
            // 接缝比两块屏幕相贴的那段每头短 4 像素。
            const from = l.vertical ? edgeY(l.y) : edgeX(l.x);
            const to = l.vertical ? edgeY(l.y + l.length) : edgeX(l.x + l.length);
            const length = Math.max(12, to - from - GAP - 8);
            const start = Math.round((from + to - length) / 2);
            return (
              <Tip key={l.key} text={t("跨屏接缝，点一下切换映射", "Crossing seam. Click to switch edge mapping.")}><button
                type="button"
                className={`fa-seam ${l.vertical ? "fa-seam-v" : "fa-seam-h"}`}
                style={
                  l.vertical
                    ? { left: edgeX(l.x) - SEAM / 2, top: start, height: length }
                    : { top: edgeY(l.y) - SEAM / 2, left: start, width: length }
                }
               
                aria-label={t(`切换跨屏映射，当前为${mappingLabel}`, `Switch edge mapping, currently ${mappingLabel}`)}
                onClick={toggleMapping}
              >
                <span className="fa-seam-preview" aria-hidden="true" />
              </button></Tip>
            );
          })}
        </div>
        {children}
      </div>

      <div className="fa-map-footer">
        <span>
          <i className={`fa-seam-key ${links.length ? "enabled" : ""}`} />
          {links.length ? t(`${links.length} 条跨屏接缝`, `${links.length} crossing seam${links.length === 1 ? "" : "s"}`) : t("暂无可用跨屏接缝", "No crossing seams yet")}
        </span>
        <span>
          <i className="fa-input-key" />
          {t("键鼠所在", "Keyboard & mouse")}
        </span>
        {apart.length > 0 ? (
          <span className="fa-map-hint attention">
            {links.length === 0
              ? t("不同电脑的屏幕还没有相贴，拖到挨在一起才能跨屏", "Screens of different computers aren't touching yet. Drag them together to cross between them.")
              : t(
                  `${apart.length === 1 ? `「${apart[0]}」` : `${apart.length} 台电脑`}还没和其他电脑的屏幕相贴，键鼠跨不过去`,
                  apart.length === 1
                    ? `"${apart[0]}" isn't touching another computer's screen, so the keyboard and mouse can't cross to it`
                    : `${apart.length} computers aren't touching another computer's screen, so the keyboard and mouse can't cross to them`,
                )}
          </span>
        ) : (
          <span className="fa-map-hint">{t("方向键也可移动已聚焦设备", "Arrow keys also move the focused device")}</span>
        )}
      </div>
    </section>
  );
}
