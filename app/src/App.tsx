import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Switch, Toast as RadixToast, Tooltip } from "radix-ui";
import { api, inTauri } from "./api";
import { AddDeviceDialog, ConfirmDialog, OS_TEXT, PERMISSION_TEXT, PairingDialog, ProblemNote } from "./Dialogs";
import { HotkeysPage } from "./HotkeySettings";
import { LayoutMap } from "./LayoutMap";
import { Onboarding } from "./Onboarding";
import { HOLD_OPTIONS, useDeviceNameInput } from "./SettingsControls";
import { SettingsPage, type SettingsSection } from "./SettingsPage";
import { TransfersPage, formatBytes } from "./Transfers";
import type { AuthKind, DeviceView, Settings, StateView } from "./types";
import { UpdateBanner, useUpdater } from "./Updater";
import {
  Appear,
  ChevronRightIcon,
  ClipboardIcon,
  CloseIcon,
  CursorIcon,
  DeviceIcon,
  EASE,
  EdgeIcon,
  InfoIcon,
  KeyboardIcon,
  LayoutIcon,
  LockIcon,
  Logo,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  Select,
  Settled,
  SettingsIcon,
  ShieldIcon,
  Tip,
  TransferIcon,
  TransfersIcon,
  WakeIcon,
  WarnIcon,
  isMac,
  latencyText,
  motion,
  resolution,
  statusText,
  useChangeMotion,
  usePageMotion,
} from "./ui";

type Tab = "layout" | "transfers" | "hotkeys" | "settings";
const TABS: readonly Tab[] = ["layout", "transfers", "hotkeys", "settings"];

const LATENCY_TEXT = { good: "流畅", fair: "一般", poor: "偏高" } as const;

/** 设备列表里每一行右边的状态。 */
function deviceState(d: DeviceView) {
  if (d.active) return <span className="fa-device-state input">控制中</span>;
  const text = statusText(d);
  if (d.status === "connected" && !d.paused && d.remote_paused)
    return (
      <Tip text="对方暂停了共享，恢复后可以再切过去"><span className="fa-device-state">
        {text}
      </span></Tip>
    );
  if (d.status === "connected" && !d.paused && d.locked)
    return (
      <Tip text="对方停在锁屏界面，需要在那台电脑上解锁"><span className="fa-device-state">
        {text}
      </span></Tip>
    );
  const kind = d.paused ? "" : d.status === "connected" ? "connected" : d.status === "offline" ? "offline" : "";
  return <span className={`fa-device-state ${kind}`}>{text}</span>;
}

interface Toast {
  id: number;
  text: string;
  /** 显示多久（毫秒），按字数算。 */
  duration: number;
}

export default function App() {
  const [state, setStateRaw] = useState<StateView | null>(null);
  // 引擎并发推送时，先算出来的状态可能后到：只收不比手里旧的。
  // 布局没变时沿用原来那个对象：每份状态都是新反序列化出来的，不这样的话布局图里按 `layout`
  // 缓存的计算每次推送都白算一遍。
  const setState = useCallback(
    (next: StateView) =>
      setStateRaw((prev) => {
        if (prev && next.seq < prev.seq) return prev;
        const sameLayout = prev && JSON.stringify(prev.layout) === JSON.stringify(next.layout);
        return sameLayout ? { ...next, layout: prev.layout } : next;
      }),
    [],
  );
  const [tab, setTab] = useState<Tab>("layout");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [selected, setSelected] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<DeviceView | null>(null);
  const toastId = useRef(0);
  const updater = useUpdater();

  const toast = useCallback((text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, duration: Math.min(18000, Math.max(4200, text.length * 100)) }]);
  }, []);
  // 通知自己到时间或被关掉后，等它淡出完再从列表里拿掉。
  const dropToast = (id: number) => window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 200);

  useEffect(() => {
    const unsubs: Promise<() => void>[] = [
      api.onState(setState),
      api.onNotice(toast),
      // 传文件期间只有进度在变：单独更新传输列表。
      api.onTransfers((transfers) => setStateRaw((prev) => prev && { ...prev, transfers })),
    ];
    api.getState().then(setState);
    // 从系统设置授权回来后刷新权限状态。
    const onFocus = () => api.getState().then(setState);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      unsubs.forEach((p) => p.then((f) => f()));
    };
  }, [toast, setState]);

  // 配对开始后关闭"添加设备"对话框，避免两个弹窗叠在一起。
  const pairingCount = state?.pairings.length ?? 0;
  useEffect(() => {
    if (pairingCount > 0) setAdding(false);
  }, [pairingCount]);

  const missingCount = state?.permissions.filter((p) => p.state !== "granted" && p.state !== "not_applicable").length ?? 0;
  const mode = !state ? "sharing" : missingCount > 0 ? "permission" : state.settings.sharing_paused ? "paused" : state.locked || state.auto_lock ? "locked" : "sharing";
  const statusRef = useRef<HTMLSpanElement>(null);
  useChangeMotion(statusRef, mode, [{ opacity: 0.58, transform: "scale(.94)" }, { opacity: 1, transform: "none" }], 185);
  const pageRef = useRef<HTMLDivElement>(null);
  usePageMotion(pageRef, tab, TABS, 11, 225);

  if (!state) return <div className="fa-loading">正在启动…</div>;

  const s = state.settings;
  const update = (patch: Partial<Settings>) => api.updateSettings({ ...s, ...patch });
  const active = state.devices.find((d) => d.has_input);
  const controller = state.controlled_by ? state.devices.find((d) => d.id === state.controlled_by) : undefined;
  const sel = state.devices.find((d) => d.id === selected) ?? state.devices.find((d) => d.status === "local") ?? state.devices[0];
  const selDisplays = sel ? state.layout.displays.filter((d) => d.id.device === sel.id) : [];
  const missingPerms = state.permissions.filter((p) => p.state !== "granted" && p.state !== "not_applicable");
  const onlyLocal = state.devices.length === 1;
  const pairing = state.pairings[0];
  const pendingTransfers = state.transfers.filter((t) => t.status === "running").length + (state.file_offer ? 1 : 0);
  const mapping = s.mapping === "Continuous" ? "严格对齐" : "按比例";
  const openSettings = (section: SettingsSection) => {
    setSettingsSection(section);
    setTab("settings");
  };

  const handleDrop = (device: string, dx: number, dy: number, snap: number) => {
    api.moveDevice(device, dx, dy, snap).catch((e) => toast(String(e)));
  };
  const toggleMapping = () => {
    const next = s.mapping === "Continuous" ? "Proportional" : "Continuous";
    update({ mapping: next });
    toast(`跨屏映射已切换为：${next === "Continuous" ? "严格对齐" : "按比例"}`);
  };

  const statusLabel = { permission: "需要授权", paused: "已暂停", locked: state.locked ? "已锁定本机" : `已自动锁定：${state.auto_lock?.app ?? ""}`, sharing: "共享中" }[mode];
  const statusTip =
    mode === "locked" && !state.locked && state.auto_lock
      ? state.auto_lock.kind === "fullscreen"
        ? `「${state.auto_lock.app}」正全屏显示，键鼠自动锁定在本机，退出全屏后恢复。在 设置 › 跨屏与键鼠 里可以关掉。`
        : `「${state.auto_lock.app}」在前台，键鼠自动锁定在本机，切到别的应用后恢复。在 设置 › 跨屏与键鼠 里可以改名单。`
      : undefined;

  const navigation: [Tab, string, ReactNode, number][] = [
    ["layout", "桌面布局", <LayoutIcon />, 0],
    ["transfers", "文件传输", <TransfersIcon />, pendingTransfers],
    ["hotkeys", "快捷键", <KeyboardIcon />, 0],
    ["settings", "设置", <SettingsIcon />, missingPerms.length],
  ];

  return (
    <Tooltip.Provider delayDuration={460} skipDelayDuration={180} disableHoverableContent>
    <RadixToast.Provider swipeDirection="right" label="通知">
    <div className={`fa-shell ${inTauri && isMac ? "mac-overlay" : ""}`}>
      <div className="fa-frame" inert={!state.onboarded}>
        <aside className="fa-navigation" data-tauri-drag-region>
          <div className="fa-brand" data-tauri-drag-region>
            <Logo size={34} />
            <div data-tauri-drag-region>
              <strong data-tauri-drag-region>流界</strong>
              <span data-tauri-drag-region>FlowAcross</span>
            </div>
          </div>
          <nav aria-label="主导航">
            {navigation.map(([id, label, icon, badge]) => (
              <button key={id} className="fa-nav-item" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
                {icon}
                <span>{label}</span>
                {badge > 0 && <span className={`fa-nav-count ${id === "settings" ? "warning" : ""}`}>{badge}</span>}
              </button>
            ))}
          </nav>
          <div className="fa-nav-footer" data-tauri-drag-region>
            <ShieldIcon />
            <span>局域网直连</span>
          </div>
        </aside>

        <div className="fa-main">
          <header className="fa-topbar" data-tauri-drag-region>
            <div className="fa-live" aria-label="共享状态" data-tauri-drag-region>
              <Tip text={statusTip}><span ref={statusRef} className="fa-status" data-mode={mode}>
                <i />
                {statusLabel}
              </span></Tip>
              <span className="fa-route">
                <CursorIcon size={14} />
                {controller ? (
                  <>
                    <span>正在被</span>
                    <strong>{controller.name}</strong>
                    <span>控制</span>
                  </>
                ) : (
                  <>
                    <span>键鼠在</span>
                    <strong>{active?.name ?? state.local.name}</strong>
                  </>
                )}
              </span>
            </div>
            <div className="fa-top-actions">
              <Tip text="阻止本机键鼠切到其他设备；仍允许对方控制本机，并保留剪贴板和文件共享"><button
                className="fa-button"
                aria-pressed={state.locked}
               
                onClick={() => api.setLocked(!state.locked)}
              >
                <LockIcon />
                <span>{state.locked ? "解除锁定" : "锁定本机"}</span>
              </button></Tip>
              <Tip text={s.sharing_paused ? "恢复键鼠、剪贴板和文件共享" : "暂停双向键鼠、剪贴板和文件共享，并取消正在进行的传输"}><button
                className="fa-button"
                aria-pressed={s.sharing_paused}
               
                onClick={() => update({ sharing_paused: !s.sharing_paused })}
              >
                {s.sharing_paused ? <PlayIcon /> : <PauseIcon />}
                <span>{s.sharing_paused ? "恢复共享" : "暂停共享"}</span>
              </button></Tip>
              <button className="fa-button primary" onClick={() => setAdding(true)}>
                <PlusIcon />
                <span>添加设备</span>
                {state.nearby.length > 0 && <span className="fa-button-dot" />}
              </button>
            </div>
          </header>

          <div className="fa-page" ref={pageRef}>
            {tab === "layout" && (
              <Settled>
                <div className="fa-layout-view">
                  <main className="fa-workspace">
                    <div className="fa-workspace-title">
                      <div>
                        <h1>桌面布局</h1>
                        <p>拖动设备，将屏幕边缘贴合以跨屏控制。</p>
                      </div>
                    </div>

                    <div className="fa-notices">
                      {state.config_warning && (
                        <Appear motion="down" className="fa-notice" role="status">
                          <span className="fa-notice-icon">
                            <WarnIcon />
                          </span>
                          <span className="fa-notice-text">{state.config_warning}</span>
                          <button className="fa-button" onClick={() => api.dismissConfigWarning()}>
                            知道了
                          </button>
                        </Appear>
                      )}
                      {missingPerms.length > 0 && (
                        <Appear motion="down" className="fa-notice" role="status">
                          <span className="fa-notice-icon">
                            <WarnIcon />
                          </span>
                          <span className="fa-notice-text">
                            缺少「{missingPerms.map((p) => PERMISSION_TEXT[p.kind].name).join("、")}」权限，暂时无法控制其他电脑。
                          </span>
                          <button className="fa-button primary" onClick={() => openSettings("permissions")}>
                            去授权
                          </button>
                        </Appear>
                      )}
                      <AuthBanners state={state} />
                      <UpdateBanner updater={updater} />
                    </div>

                    <LayoutMap
                      layout={state.layout}
                      devices={state.devices}
                      selected={sel?.id ?? ""}
                      onSelect={setSelected}
                      onDrop={handleDrop}
                      reserveBottom={onlyLocal ? 84 : 0}
                      mappingLabel={mapping}
                      onToggleMapping={toggleMapping}
                    >
                      {onlyLocal && (
                        <div className="fa-map-empty">
                          <div>
                            <strong>还没有连接其他电脑</strong>
                            <p>在另一台电脑上安装并打开流界，然后点「添加设备」完成配对。</p>
                          </div>
                          <button className="fa-button primary" onClick={() => setAdding(true)}>
                            <PlusIcon />
                            添加设备
                          </button>
                        </div>
                      )}
                    </LayoutMap>

                    {state.file_offer && (
                      <Appear motion="up" className="fa-incoming" role="status">
                        <span className="fa-incoming-icon">
                          <TransferIcon incoming />
                        </span>
                        <div>
                          <strong>{state.file_offer.label}</strong>
                          <p>
                            {state.file_offer.peer_name} · {state.file_offer.files} 个文件 · {formatBytes(state.file_offer.bytes)}
                          </p>
                        </div>
                        <button className="fa-button" onClick={() => setTab("transfers")}>
                          查看
                        </button>
                        <button className="fa-button primary" onClick={() => api.acceptFiles()}>
                          接收
                        </button>
                      </Appear>
                    )}
                  </main>

                  <aside className="fa-inspector" aria-label="设备与跨屏设置">
                    <section className="fa-device-list fa-scroll">
                      <h2>
                        设备 <span>{state.devices.length}</span>
                      </h2>
                      {state.devices.map((d) => {
                        const screens = state.layout.displays.filter((x) => x.id.device === d.id).length;
                        return (
                          <button key={d.id} type="button" className="fa-device-row" aria-pressed={sel?.id === d.id} onClick={() => setSelected(d.id)}>
                            <DeviceIcon os={d.os} />
                            <span className="fa-device-name">
                              <strong>{d.name}</strong>
                              <small>
                                {OS_TEXT[d.os]} · {screens} 屏{d.status === "local" ? " · 本机" : ""}
                              </small>
                            </span>
                            {deviceState(d)}
                          </button>
                        );
                      })}
                    </section>

                    <div className="fa-inspector-body fa-scroll">
                      {sel && (
                        <section className="fa-device-details">
                          <div className="fa-details-heading">
                            <h2>设备详情</h2>
                            {sel.status === "connected" && sel.latency_ms !== null && (
                              <Tip text="到这台电脑的网络延迟（往返时间）"><span className={`fa-latency ${sel.latency_level ?? ""}`}>
                                <i />
                                {latencyText(sel.latency_ms)}
                                {sel.latency_level ? ` · ${LATENCY_TEXT[sel.latency_level]}` : ""}
                              </span></Tip>
                            )}
                          </div>

                          {sel.status === "local" && <RenameField current={sel.name} />}
                          {sel.status === "local" && sel.can_switch && (
                            <button className="fa-button primary wide" onClick={() => api.switchToDevice(sel.id).catch((e) => toast(String(e)))}>
                              把键鼠切回本机
                            </button>
                          )}
                          {sel.status === "connected" && (
                            <Tip text={
                                sel.has_input
                                  ? undefined
                                  : sel.can_switch
                                    ? "不用把鼠标推过屏幕边，直接把键鼠切过去"
                                    : state.auto_lock
                                      ? `现在切不过去：「${state.auto_lock.app}」${state.auto_lock.kind === "fullscreen" ? "正全屏显示" : "在前台"}，键鼠已自动锁定在本机`
                                      : "现在切不过去：已暂停、已锁定在本机，或对方暂停了共享"
                              }>
                              {/* 禁用的按钮收不到鼠标事件，提示挂在外面这层上。 */}
                              <span className="fa-tip-wrap">
                                <button
                                  className={`fa-button wide ${sel.has_input ? "" : "primary"}`}
                                  disabled={sel.has_input || !sel.can_switch}
                                  onClick={() => api.switchToDevice(sel.id).catch((e) => toast(String(e)))}
                                >
                                  <CursorIcon size={14} />
                                  {sel.has_input ? "键鼠已在此设备" : "把键鼠切到这里"}
                                </button>
                              </span>
                            </Tip>
                          )}
                          {sel.status === "offline" && (
                            <button className="fa-button primary wide" onClick={() => api.connectDevice(sel.id)}>
                              重新连接
                            </button>
                          )}
                          {sel.status === "connecting" && (
                            <button className="fa-button wide" disabled>
                              正在连接…
                            </button>
                          )}

                          {sel.problem && sel.status !== "connected" && <ProblemNote problem={sel.problem} />}

                          <dl className="fa-display-specs">
                            {selDisplays.length === 0 && (
                              <div>
                                <dt className="fa-muted">还没有收到屏幕信息</dt>
                              </div>
                            )}
                            {selDisplays.map((d) => (
                              <div key={d.id.local}>
                                <dt>{d.name}</dt>
                                <dd>{resolution(d, sel.os, true)}</dd>
                              </div>
                            ))}
                          </dl>

                          {sel.status === "connected" && sel.latency_level === "fair" && (
                            <p className="fa-device-note">延迟一般，光标可能略微跟手慢。两台电脑用网线或 5 GHz Wi‑Fi 连到同一台路由器会更流畅。</p>
                          )}
                          {sel.status === "connected" && sel.latency_level === "poor" && (
                            <p className="fa-device-note">
                              延迟偏高，光标和打字会明显滞后。可以依次试试：两台电脑改用网线，或连到同一台路由器的 5 GHz Wi‑Fi；关掉 VPN / 代理软件；暂停正在占满网络的下载或视频
                              {state.low_latency.supported ? "；在 设置 › 跨屏与键鼠 里打开「低延迟模式」" : ""}。
                            </p>
                          )}
                          {sel.status === "offline" && (
                            <p className="fa-device-note">
                              {sel.manual
                                ? "多次自动连接没有成功，已停止自动连接。处理好之后点「重新连接」；对方的流界重新打开时也会自己连回来。"
                                : "正在等待对方上线，会自动重新连接。"}
                            </p>
                          )}
                          {sel.status === "connected" && sel.locked && (
                            <p className="fa-device-note">
                              {sel.os === "Linux" || sel.os === "Other"
                                ? "对方停在锁屏界面。可以切过去直接输入密码试试，输不进去的话需要在那台电脑上解锁。"
                                : "对方停在锁屏界面，需要在那台电脑上用它自己的键盘解锁：系统的锁屏界面不接受其他电脑发来的按键。"}
                            </p>
                          )}
                          {sel.status === "connected" && !sel.can_wake && (
                            <p className="fa-device-note">「唤醒屏幕」用不了：对方的流界版本太旧，升级到 0.2.3 或更高版本后可用。</p>
                          )}

                          {sel.status !== "local" && (
                            <div className="fa-device-actions">
                              {sel.status === "connected" && (
                                <Tip text="对方屏幕熄灭后点亮它"><button
                                  className="fa-text-button"
                                  disabled={!sel.can_wake}
                                 
                                  onClick={() =>
                                    api
                                      .wakeDevice(sel.id)
                                      .then(() => toast(`已请「${sel.name}」点亮屏幕`))
                                      .catch((e) => toast(String(e)))
                                  }
                                >
                                  <WakeIcon />
                                  唤醒屏幕
                                </button></Tip>
                              )}
                              <button className="fa-text-button" onClick={() => api.setDevicePaused(sel.id, !sel.paused)}>
                                {sel.paused ? "恢复此设备" : "暂停此设备"}
                              </button>
                              <button className="fa-text-button danger" onClick={() => setRemoving(sel)}>
                                移除设备
                              </button>
                            </div>
                          )}
                        </section>
                      )}

                      <section className="fa-quick-settings" aria-labelledby="fa-quick-title">
                        <div className="fa-details-heading">
                          <h2 id="fa-quick-title">常用设置</h2>
                          <button type="button" className="fa-text-button fa-quick-more" onClick={() => openSettings("crossing")}>
                            全部设置 <ChevronRightIcon />
                          </button>
                        </div>
                        <div className="fa-quick-group">
                          <QuickSwitch icon={<ClipboardIcon />} label="共享剪贴板" checked={s.clipboard} onChange={(v) => update({ clipboard: v })} />
                          {!state.unsupported.edge_glow && (
                            <QuickSwitch
                              icon={<EdgeIcon />}
                              label="跨屏边缘提示"
                              checked={s.edge_glow}
                              onChange={(v) => {
                                update({ edge_glow: v });
                                if (v && mode === "sharing") previewSeams();
                              }}
                            />
                          )}
                          {!state.unsupported.hold_key && (
                            <div className="fa-quick-row">
                              <span id="fa-quick-hold-label" className="fa-quick-label">
                                <CursorIcon size={16} />
                                跨屏触发
                              </span>
                              <Select
                                labelledBy="fa-quick-hold-label"
                                value={s.hold_key}
                                options={HOLD_OPTIONS.map((o) => (o.value === "none" ? { value: o.value, label: "直接跨屏" } : { value: o.value, label: `按住 ${o.label}`, hold: o.label }))}
                                onChange={(v) => update({ hold_key: v })}
                              />
                            </div>
                          )}
                        </div>
                      </section>
                    </div>
                  </aside>
                </div>
              </Settled>
            )}

            {tab === "transfers" && (
              <Settled>
                <TransfersPage state={state} update={update} onError={toast} />
              </Settled>
            )}
            {tab === "hotkeys" && <HotkeysPage state={state} update={update} />}
            {tab === "settings" && <SettingsPage state={state} updater={updater} section={settingsSection} onSection={setSettingsSection} onError={toast} />}
          </div>
        </div>
      </div>

      {!state.onboarded && <Onboarding state={state} />}
      {adding && <AddDeviceDialog nearby={state.nearby} onClose={() => setAdding(false)} />}
      {removing && (
        <ConfirmDialog
          title={`移除「${removing.name}」？`}
          body={
            removing.status === "connected"
              ? "移除后两台电脑都会删除彼此的配对记录，不再自动连接。之后想再用需要重新配对。"
              : "对方现在没有连着，只会删除这台电脑上的配对记录；对方那边还留着这台电脑，要在它的流界里也移除一次。之后想再用需要重新配对。"
          }
          confirm="确认移除"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            api.removeDevice(removing.id);
            setRemoving(null);
            setSelected(null);
          }}
        />
      )}
      {pairing && <PairingDialog pairing={pairing} />}
      {toasts.map((t) => (
        <RadixToast.Root key={t.id} className="fa-toast" duration={t.duration} onOpenChange={(open) => !open && dropToast(t.id)}>
          <RadixToast.Description>{t.text}</RadixToast.Description>
          <RadixToast.Close aria-label="关闭提示">
            <CloseIcon />
          </RadixToast.Close>
        </RadixToast.Root>
      ))}
      <RadixToast.Viewport className="fa-toast-viewport" />
    </div>
    </RadixToast.Provider>
    </Tooltip.Provider>
  );
}

const AUTH_TEXT: Record<AuthKind, { ask: string; lost: string }> = {
  capture: { ask: "捕获这台电脑的键鼠", lost: "键鼠暂时切不到其他电脑" },
  inject: { ask: "控制这台电脑的键鼠", lost: "其他电脑的键鼠暂时操作不了这台电脑" },
};

/**
 * 系统授权（Linux 的 GNOME / KDE）：弹窗在等时显示倒计时，没拿到授权时给「重新授权」。
 * 剩余秒数由引擎在弹窗出现时给一次，之后界面自己往下数。
 */
function AuthBanners({ state }: { state: StateView }) {
  const prompt = state.auth_prompt;
  const [left, setLeft] = useState(prompt?.seconds_left ?? 0);
  useEffect(() => {
    if (!prompt) return;
    const end = Date.now() + prompt.seconds_left * 1000;
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [prompt?.kind, prompt?.seconds_left]);

  return (
    <>
      {prompt && (
        <Appear motion="down" className="fa-notice info" role="status">
          <span className="fa-notice-icon">
            <InfoIcon />
          </span>
          <span className="fa-notice-text">
            系统正在询问是否允许流界{AUTH_TEXT[prompt.kind].ask}，请在弹出的系统窗口里点「允许」或「共享」。
            还剩 <strong className="fa-countdown">{left}</strong> 秒，到时间没选的话窗口会自动关闭，需要时再问。
          </span>
        </Appear>
      )}
      {!prompt && state.auth_denied.length > 0 && (
        <Appear motion="down" className="fa-notice" role="status">
          <span className="fa-notice-icon">
            <WarnIcon />
          </span>
          <span className="fa-notice-text">
            流界没有拿到系统授权：{state.auth_denied.map((k) => AUTH_TEXT[k].lost).join("，")}。下次需要时会再询问一次。
          </span>
          <button className="fa-button primary" onClick={() => api.retryAuthorization()}>
            重新授权
          </button>
        </Appear>
      )}
    </>
  );
}

/** 本机的设备名称：失去焦点、按回车或点「改名」时保存。 */
function RenameField({ current }: { current: string }) {
  const input = useDeviceNameInput(current);
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="fa-rename">
      <span className="fa-text-field">
        <input ref={field} aria-label="本机设备名称" {...input} />
      </span>
      {/* macOS 的 WebView 里点按钮不会让输入框失去焦点，这里主动让它失焦来保存。 */}
      <button className="fa-button" onClick={() => field.current?.blur()}>
        改名
      </button>
    </div>
  );
}

/** 「常用设置」里的一行开关：整行都能点，拨动时从右往左扫过一道浅蓝。 */
function QuickSwitch({ icon, label, checked, disabled, onChange }: { icon: ReactNode; label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  const feedback = useRef<HTMLSpanElement>(null);
  return (
    <Switch.Root
      checked={checked}
      disabled={disabled}
      className="fa-quick-row fa-quick-switch"
      onCheckedChange={(v) => {
        for (const animation of feedback.current?.getAnimations() ?? []) animation.cancel();
        motion(feedback.current, [{ opacity: 0.92, transform: "scaleX(.68)" }, { opacity: 0, transform: "scaleX(1)" }], 270);
        onChange(v);
      }}
    >
      <span ref={feedback} className="fa-quick-feedback" aria-hidden="true" />
      <span className="fa-quick-label">
        {icon}
        {label}
      </span>
      <span className={`fa-toggle ${checked ? "on" : ""}`} aria-hidden="true">
        <Switch.Thumb className="fa-toggle-knob" />
      </span>
    </Switch.Root>
  );
}

/** 打开「跨屏边缘提示」时，布局图上的接缝亮一下，示意它指的是哪里。 */
function previewSeams() {
  for (const preview of document.querySelectorAll(".fa-seam-preview")) {
    for (const animation of preview.getAnimations()) animation.cancel();
    const scale = preview.parentElement?.classList.contains("fa-seam-v") ? "scaleY" : "scaleX";
    motion(
      preview,
      [
        { opacity: 0.15, transform: `${scale}(.10)`, easing: EASE },
        { opacity: 1, transform: `${scale}(1)`, offset: 0.39 },
        { opacity: 0.76, transform: `${scale}(1)`, offset: 0.61 },
        { opacity: 0, transform: `${scale}(1)` },
      ],
      560,
      "linear",
    );
  }
}
