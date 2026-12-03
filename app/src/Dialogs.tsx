import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AlertDialog, Dialog } from "radix-ui";
import { api } from "./api";
import { t } from "./i18n";
import type { NearbyView, Os, PairingView, PermissionKind, PermissionView, ProblemView } from "./types";
import { CheckIcon, CloseIcon, DeviceIcon, Radar, WarnIcon, motion, useChangeMotion } from "./ui";

export const OS_TEXT: Record<Os, string> = {
  MacOs: "macOS",
  Windows: "Windows",
  Linux: "Linux",
  Other: t("其他系统", "Other"),
};

/** 刚有一个对话框关掉（同一次渲染里）：紧接着打开的那个从右边滑进来，关掉的那个不再播退出。 */
let justClosed: { taken: boolean } | null = null;

/** 对话框里的标题和说明用哪一套组件：确认框用 AlertDialog，其余用 Dialog。 */
const DialogParts = createContext<typeof Dialog | typeof AlertDialog>(Dialog);

export function ModalTitle({ children }: { children: ReactNode }) {
  const Parts = useContext(DialogParts);
  return <Parts.Title className="fa-dialog-title">{children}</Parts.Title>;
}

export function ModalDescription({ children }: { children: ReactNode }) {
  const Parts = useContext(DialogParts);
  return <Parts.Description className="fa-dialog-desc">{children}</Parts.Description>;
}

/**
 * 对话框（Radix Dialog；`kind="confirm"` 时是 AlertDialog，点外面不会关）。
 * 打开时淡入并上浮；关闭时把原样复制一份留在原地淡出，真正的对话框和焦点立即释放。
 * `onClose`：给了就可以按 Esc 或点外面关闭。
 */
export function Modal({ children, onClose, kind = "" }: { children: ReactNode; onClose?: () => void; kind?: "pair" | "confirm" | "" }) {
  // 内容是挂到 body 上的，第一次渲染时还没有：等拿到遮罩那层再播动效。
  const [layer, setLayer] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const box = layer?.firstElementChild as HTMLElement | null;
    if (!layer || !box) return;
    const swapped = justClosed;
    if (swapped) swapped.taken = true;
    else motion(layer, [{ opacity: 0.3 }, { opacity: 1 }], 185);
    motion(box, [swapped ? { opacity: 0.66, transform: "translateX(12px)" } : { opacity: 0.88, transform: "translateY(8px) scale(.985)" }, { opacity: 1, transform: "none" }], swapped ? 200 : 245);

    return () => {
      const host = layer.parentElement;
      const ghost = layer.cloneNode(true) as HTMLElement;
      const opacity = getComputedStyle(layer).opacity;
      const transform = getComputedStyle(box).transform;
      const closed = { taken: false };
      justClosed = closed;
      queueMicrotask(() => {
        if (justClosed === closed) justClosed = null;
        // 还连在页面上：不是真的关了（开发模式下 React 会把副作用多跑一遍）。
        if (closed.taken || layer.isConnected || !host) return;
        ghost.className = "fa-dialog-exit";
        ghost.inert = true;
        ghost.setAttribute("aria-hidden", "true");
        for (const el of ghost.querySelectorAll("[id], [role]")) {
          el.removeAttribute("id");
          el.removeAttribute("role");
        }
        host.append(ghost);
        motion(ghost.firstElementChild, [{ transform }, { transform: "translateY(4px) scale(.987)" }], 135);
        const fade = motion(ghost, [{ opacity }, { opacity: 0 }], 135);
        const release = () => ghost.remove();
        if (fade) fade.finished.then(release, release);
        else release();
      });
    };
  }, [layer]);

  const Parts = kind === "confirm" ? AlertDialog : Dialog;
  return (
    <DialogParts.Provider value={Parts}>
      <Parts.Root open onOpenChange={(open) => !open && onClose?.()}>
        <Parts.Portal>
          <Parts.Overlay ref={setLayer} className="fa-dialog-overlay">
            <Parts.Content
              className={`fa-dialog ${kind}`}
              // 不让焦点自动跳到第一个按钮上（确认框除外：它默认落在「取消」上）。
              onOpenAutoFocus={(e) => {
                if (kind === "confirm") return;
                e.preventDefault();
                (e.currentTarget as HTMLElement).focus({ preventScroll: true });
              }}
            >
              {children}
            </Parts.Content>
          </Parts.Overlay>
        </Parts.Portal>
      </Parts.Root>
    </DialogParts.Provider>
  );
}

export function Spinner() {
  return <span className="fa-spinner" aria-hidden="true" />;
}

/** 连不上的原因和按顺序排查的步骤（设备详情、「添加设备」窗口共用）。 */
export function ProblemNote({ problem }: { problem: ProblemView }) {
  return (
    <div className="fa-device-problem" role="status">
      <strong>
        <WarnIcon /> {t("连接排查", "Connection troubleshooting")}
      </strong>
      <p>{problem.summary}</p>
      {problem.steps.length > 0 && (
        <ol>
          {problem.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** 附近运行流界、尚未配对的电脑。 */
export function NearbyList({ nearby }: { nearby: NearbyView[] }) {
  if (nearby.length === 0) {
    return (
      <div className="fa-nearby-empty">
        <strong>{t("正在查找同一网络中运行流界的电脑…", "Looking for computers running FlowAcross on this network…")}</strong>
        <ul>
          <li>{t("在另一台电脑上安装并打开流界", "Install and open FlowAcross on the other computer")}</li>
          <li>{t("两台电脑需要连接同一个 Wi‑Fi 或局域网", "Both computers need to be on the same Wi‑Fi or local network")}</li>
          <li>{t("公司或公共网络、访客 Wi‑Fi 可能不让设备互相发现，可以换成家用网络试试", "Work, public, and guest Wi‑Fi networks may stop devices from finding each other. Try a home network instead.")}</li>
          <li>{t("开着 VPN 或代理软件时，先关掉它的「虚拟网卡 / TUN 模式」", "If a VPN or proxy app is running, turn off its virtual network adapter (TUN mode) first")}</li>
          <li>{t("Windows 第一次打开流界时，防火墙的弹窗要点「允许」；Mac 要允许流界访问「本地网络」", 'On Windows, click "Allow" in the firewall prompt the first time FlowAcross opens. On a Mac, allow FlowAcross to access "Local Network".')}</li>
        </ul>
      </div>
    );
  }
  return (
    <ul className="fa-nearby-list">
      {nearby.map((d) => (
        <li key={d.id} className="fa-nearby-card">
          <div className="fa-nearby-row">
            <DeviceIcon os={d.os} nearby />
            <div>
              <strong>{d.name}</strong>
              <small>{OS_TEXT[d.os]} · {t("可配对", "Ready to pair")}</small>
            </div>
            <button className="fa-button primary" disabled={d.connecting} onClick={() => api.pairWith(d.id)}>
              {d.connecting ? t("连接中…", "Connecting…") : d.problem ? t("重试", "Retry") : t("配对", "Pair")}
            </button>
          </div>
          {d.problem && !d.connecting && <ProblemNote problem={d.problem} />}
        </li>
      ))}
    </ul>
  );
}

/** 「一直在找」的那行字。 */
export function Scanning({ children }: { children: ReactNode }) {
  return (
    <span className="fa-scanning">
      <Radar />
      {children}
    </span>
  );
}

export function AddDeviceDialog({ nearby, onClose }: { nearby: NearbyView[]; onClose: () => void }) {
  return (
    <Modal onClose={onClose}>
      <div className="fa-dialog-head">
        <div>
          <ModalTitle>{t("添加设备", "Add device")}</ModalTitle>
          <ModalDescription>
            {t(
              "选择要配对的电脑。配对时两台电脑会显示同一个 6 位配对码，核对一致后分别确认即可。",
              "Choose a computer to pair with. Both computers will show the same 6-digit pairing code. Check that they match, then confirm on each.",
            )}
          </ModalDescription>
        </div>
        <Dialog.Close className="fa-icon-button" aria-label={t("关闭添加设备窗口", "Close Add device")}>
          <CloseIcon />
        </Dialog.Close>
      </div>
      <NearbyList nearby={nearby} />
      <div className="fa-dialog-actions spread">
        <Scanning>{t("正在自动查找附近的电脑", "Looking for nearby computers")}</Scanning>
        <Dialog.Close className="fa-button">{t("关闭", "Close")}</Dialog.Close>
      </div>
    </Modal>
  );
}

/** 配对两边各自的确认状态；状态一变那一格亮一下。 */
function PairSide({ ok, text }: { ok: boolean; text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useChangeMotion(ref, ok, [{ transform: "translateY(2px)", backgroundColor: "var(--fa-ok-soft)" }, { transform: "none", backgroundColor: "var(--fa-bg)" }], 220);
  return (
    <div ref={ref} className={ok ? "ok" : ""}>
      {ok ? <CheckIcon /> : <i />}
      {text}
    </div>
  );
}

export function PairingDialog({ pairing }: { pairing: PairingView }) {
  const p = pairing;
  const waiting = p.local_confirmed && !p.remote_confirmed;
  return (
    <Modal kind="pair">
      <div className="fa-dialog-head centered">
        <ModalTitle>{p.outgoing ? t(`与「${p.name}」配对`, `Pair with "${p.name}"`) : t(`「${p.name}」请求配对`, `"${p.name}" wants to pair`)}</ModalTitle>
        <ModalDescription>
          {t("请确认两台电脑上显示的配对码完全一致。", "Make sure the pairing code shown on both computers is exactly the same. ")}
          {p.outgoing
            ? t("然后在两台电脑上都点「确认配对」。", 'Then click "Confirm pairing" on both computers.')
            : t("如果你没有发起配对，请点「拒绝」。", 'If you didn\'t start this pairing, click "Decline".')}
        </ModalDescription>
      </div>
      <div className="fa-pairing-code" role="img" aria-label={t(`配对码 ${p.code}`, `Pairing code ${p.code}`)}>
        {[...p.code].map((c, i) => (
          <span key={i}>{c === " " ? null : c}</span>
        ))}
      </div>
      <div className="fa-pairing-status" aria-live="polite">
        <PairSide ok={p.local_confirmed} text={p.local_confirmed ? t("本机已确认", "Confirmed on this computer") : t("等待本机确认", "Waiting for this computer")} />
        <PairSide ok={p.remote_confirmed} text={p.remote_confirmed ? t(`${p.name} 已确认`, `Confirmed on ${p.name}`) : t(`等待 ${p.name}`, `Waiting for ${p.name}`)} />
      </div>
      <div className="fa-dialog-actions">
        <button className="fa-button" onClick={() => api.respondPairing(p.id, false)}>
          {p.outgoing ? t("取消", "Cancel") : t("拒绝", "Decline")}
        </button>
        <button className="fa-button primary" disabled={p.local_confirmed} onClick={() => api.respondPairing(p.id, true)}>
          {waiting ? t("等待对方确认…", "Waiting for the other computer…") : t("确认配对", "Confirm pairing")}
        </button>
      </div>
    </Modal>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirm,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirm: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal onClose={onCancel} kind="confirm">
      <div>
        <ModalTitle>{title}</ModalTitle>
        <ModalDescription>{body}</ModalDescription>
      </div>
      <div className="fa-dialog-actions">
        <AlertDialog.Cancel className="fa-button">{t("取消", "Cancel")}</AlertDialog.Cancel>
        <AlertDialog.Action className={`fa-button ${danger ? "destructive" : "primary"}`} onClick={onConfirm}>
          {confirm}
        </AlertDialog.Action>
      </div>
    </Modal>
  );
}

export const PERMISSION_TEXT: Record<PermissionKind, { name: string; why: string }> = {
  accessibility: {
    name: t("辅助功能", "Accessibility"),
    why: t("在本机模拟和拦截键盘鼠标，用来控制这台电脑、把键鼠交给其他电脑", "Simulates and intercepts the keyboard and mouse here, to control this computer and hand its keyboard and mouse to other computers"),
  },
  input_monitoring: { name: t("输入监控", "Input Monitoring"), why: t("读取键盘输入，转发给正在控制的电脑", "Reads keyboard input and forwards it to the computer you're controlling") },
  local_network: { name: t("本地网络", "Local Network"), why: t("发现并连接同一网络中的其他电脑", "Finds and connects to other computers on the same network") },
};

export function PermissionList({
  permissions,
  hint,
  onError,
}: {
  permissions: PermissionView[];
  hint?: string | null;
  /** 打不开系统设置时把原因告诉用户。 */
  onError?: (msg: string) => void;
}) {
  if (permissions.length === 0) {
    return <p className="fa-muted">{t("当前系统不需要额外授权。", "This system doesn't need any extra permissions.")}</p>;
  }
  const allOk = permissions.every((p) => p.state === "granted" || p.state === "not_applicable");
  return (
    <>
      {hint && !allOk && <div className="fa-perm-hint">{hint}</div>}
      <ul className="fa-perm-list">
        {permissions.map((p) => {
          const text = PERMISSION_TEXT[p.kind];
          const ok = p.state === "granted" || p.state === "not_applicable";
          return (
            <li key={p.kind} className={`fa-perm-card ${ok ? "" : "missing"}`}>
              <div>
                <strong>
                  {text.name}
                  <span className={`fa-badge ${ok ? "ok" : "warn"}`}>{ok ? t("已授权", "Granted") : t("未授权", "Not granted")}</span>
                </strong>
                <small>{text.why}</small>
              </div>
              {!ok && (
                <span className="fa-perm-actions">
                  <button className="fa-button" onClick={() => api.openPermissionSettings(p.kind).catch((e) => onError?.(String(e)))}>
                    {t("打开设置", "Open settings")}
                  </button>
                  <button className="fa-button primary" onClick={() => api.requestPermission(p.kind)}>
                    {t("授权", "Authorize")}
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
