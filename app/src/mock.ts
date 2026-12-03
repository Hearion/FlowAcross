// 浏览器预览用的内存模拟后端：不在 Tauri 窗口里时使用，方便调样式。行为尽量贴近真实引擎。

import type { Api } from "./api";
import { t } from "./i18n";
import pkg from "../package.json";
import type { LanguagePref, StateView, UpdateProgress } from "./types";

/** 和程序端一样换算界面语言：跟随系统时看浏览器语言。 */
function resolveLang(pref: LanguagePref): "zh" | "en" {
  if (pref !== "auto") return pref;
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function createMock(): Api {
  // 预览开关：?onboarding 显示首次引导，?solo 只有本机（看空状态）。
  const params = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
  let state: StateView = {
    seq: 0,
    local: { id: "local", name: t("本机（浏览器预览）", "This computer (browser preview)"), os: "MacOs" },
    onboarded: true,
    port: 24830,
    layout: {
      displays: [
        { id: { device: "local", local: "1" }, name: t("内建显示器", "Built-in Display"), rect: { x: 0, y: 0, width: 1512, height: 982 }, scale: 2, native: [3024, 1964] },
        { id: { device: "pc", local: "0" }, name: t("显示器 1", "Display 1"), rect: { x: -2560, y: -458, width: 2560, height: 1440 }, scale: 1.5, native: [3840, 2160] },
        { id: { device: "pc", local: "1" }, name: t("显示器 2", "Display 2"), rect: { x: -4480, y: -98, width: 1920, height: 1080 }, scale: 1, native: [1920, 1080] },
      ],
    },
    devices: [
      { id: "local", name: t("本机（浏览器预览）", "This computer (browser preview)"), os: "MacOs", status: "local", manual: false, active: true, has_input: true, paused: false, remote_paused: false, can_wake: false, locked: false, can_switch: false, can_send_keys: false, latency_ms: null, latency_level: null, problem: null },
      { id: "pc", name: t("书房台式机", "Study desktop"), os: "Windows", status: "connected", manual: false, active: false, has_input: false, paused: false, remote_paused: false, can_wake: true, locked: false, can_switch: true, can_send_keys: true, latency_ms: 3, latency_level: "good", problem: null },
    ],
    nearby: [{ id: "mini", name: "Mac mini", os: "MacOs", connecting: false, problem: null }],
    pairings: [],
    settings: { hold_key: "none", dwell_ms: 0, corner_guard: true, mapping: "Continuous", edge_glow: true, clipboard: true, clipboard_files: true, sharing_paused: false, auto_check_updates: true, beta_updates: false, low_latency: false, win_keys: "windows", win_keys_custom: { ctrl: "command", win: "control", alt: "option" }, wheel_speed: 100, keep_awake: false,
      hotkeys: {
        switch_left: { mods: 6, key: 0x50 },
        switch_right: { mods: 6, key: 0x4f },
        devices: [],
        mappings: [{ trigger: { mods: 6, key: 0x16 }, send: { mods: 0, key: 0x16 }, device: "pc" }],
      },
      sync_layout: true,
      auto_lock_fullscreen: false,
      auto_lock_apps: [],
      menu_bar_latency: false,
      transfer_limit_kb: 0,
      language: "auto",
    },
    locked: false,
    auto_lock: null,
    recent_apps: ["Safari", "Keynote", "Steam", "Xcode"],
    permissions: [
      { kind: "accessibility", state: "granted" },
      { kind: "input_monitoring", state: "denied" },
    ],
    permission_hint: null,
    controlled_by: null,
    low_latency: { supported: true, installed: false, active: false },
    unsupported: { hold_key: false, local_hotkey: false, local_mapping: false, dwell: false, edge_glow: false, auto_lock: false },
    keep_awake_problem: null,
    about: { version: pkg.version, protocol: 1, data_dir: "~/Library/Application Support/app.flowacross.desktop", fingerprint: "3F2A 91C0 7B44 E1D9 0A6C 55F2 8E13 B7A0" },
    transfers: [],
    file_offer: null,
    receive_dir: "~/Downloads/流界",
    config_warning: null,
    auth_prompt: null,
    auth_denied: [],
    lang: resolveLang("auto"),
  };
  // ?auth：系统授权弹窗在等（倒计时）；?auth=denied：授权被拒绝。
  if (params.get("auth") === "denied") state.auth_denied = ["capture", "inject"];
  else if (params.has("auth")) state.auth_prompt = { kind: "capture", seconds_left: 47 };
  if (params.has("onboarding")) state.onboarded = false;
  // ?config-error：看配置文件损坏的提示。
  if (params.has("config-error"))
    state.config_warning =
      t("配置文件损坏，无法读取（expected value at line 1 column 1）。已把原文件备份为 ~/Library/Application Support/app.flowacross.desktop/config.json.bad-1794235000，配对的设备和布局需要重新设置。", "The config file is damaged and can't be read (expected value at line 1 column 1). The original was backed up as ~/Library/Application Support/app.flowacross.desktop/config.json.bad-1794235000. Paired devices and the layout need to be set up again.");
  // ?files：看跨设备复制文件的各种状态。
  if (params.has("files")) {
    state.file_offer = { peer: "pc", peer_name: t("书房台式机", "Study desktop"), label: t("项目素材 等 3 项", "Project assets and 2 more"), files: 214, bytes: 3_480_000_000 };
    state.transfers = [
      { id: 3, peer: "pc", peer_name: t("书房台式机", "Study desktop"), incoming: true, label: t("季度报告.pdf 等 2 项", "Quarterly report.pdf and 1 more item"), done: 31_400_000, total: 86_000_000, status: "running", error: null, pasteable: false },
      { id: 2, peer: "pc", peer_name: t("书房台式机", "Study desktop"), incoming: false, label: t("截图 2026-11-08.png", "Screenshot 2026-11-08.png"), done: 2_100_000, total: 2_100_000, status: "done", error: null, pasteable: false },
      { id: 1, peer: "pc", peer_name: t("书房台式机", "Study desktop"), incoming: true, label: t("照片", "Photos"), done: 120_000_000, total: 512_000_000, status: "failed", error: t("磁盘空间不足，请清理后重试。", "Not enough disk space. Free up some space and try again."), pasteable: false },
    ];
  }
  // ?problem：看连不上时设备详情和「添加设备」里的原因与排查步骤；?locked：对方停在锁屏界面。
  if (params.has("problem")) {
    state.devices = state.devices.map((d) =>
      d.id === "pc"
        ? {
            ...d,
            status: "offline",
            manual: true,
            can_wake: false,
            can_switch: false,
            can_send_keys: false,
            latency_ms: null,
            latency_level: null,
            problem: {
              summary: t("能在网络里看到「书房台式机」，但连接被拦住了，多半是防火墙或 VPN / 代理软件。", "\"Study desktop\" is visible on the network, but the connection is being blocked, most likely by a firewall or VPN / proxy software."),
              steps: [
                t("在「书房台式机」上打开「Windows 安全中心 › 防火墙和网络保护 › 允许应用通过防火墙」，把 FlowAcross 的「专用」和「公用」都勾上。装了第三方安全软件的话，也在里面放行流界。", "On \"Study desktop\", open Windows Security › Firewall & network protection › Allow an app through firewall and check both Private and Public for FlowAcross. If third-party security software is installed, allow FlowAcross there too."),
                t("在这台电脑上打开「系统设置 › 网络 › 防火墙 › 选项」，关掉「阻止所有传入连接」，并把 FlowAcross 设为「允许传入连接」。", "On this computer, open System Settings › Network › Firewall › Options, turn off \"Block all incoming connections\", and set FlowAcross to \"Allow incoming connections\"."),
                t("两台电脑上如果开着 VPN 或代理软件，先退出它，或关掉它的「虚拟网卡 / TUN 模式」、打开「允许局域网连接」。这类软件会把发往局域网的流量也接管走。", "If a VPN or proxy app is running on either computer, quit it, or turn off its virtual adapter / TUN mode and turn on \"Allow LAN connections\". These apps also take over traffic meant for the local network."),
              ],
            },
          }
        : d,
    );
    state.nearby = state.nearby.map((n) => ({
      ...n,
      problem: { summary: t("在网络里找不到「Mac mini」。", "Couldn't find \"Mac mini\" on the network."), steps: [t("确认「Mac mini」开着机、没有睡眠，而且流界正在运行（托盘 / 菜单栏里有流界的图标）。", "Make sure \"Mac mini\" is on and awake, and that FlowAcross is running (its icon is in the tray / menu bar)."), t("确认两台电脑连的是同一个 Wi‑Fi 或同一个局域网。", "Make sure both computers are on the same Wi‑Fi or the same local network.")] },
    }));
  }
  // ?slow：延迟高的连接；?autolock：名单里的应用在前台，键鼠被自动锁定在本机。
  if (params.has("slow")) state.devices = state.devices.map((d) => (d.id === "pc" ? { ...d, latency_ms: 84, latency_level: "poor" } : d));
  if (params.has("autolock")) {
    state.settings = { ...state.settings, auto_lock_fullscreen: true, auto_lock_apps: ["Steam", "Parallels Desktop"] };
    state.auto_lock = { kind: "app", app: "Steam" };
    state.devices = state.devices.map((d) => (d.id === "pc" ? { ...d, can_switch: false } : d));
  }
  if (params.has("locked")) state.devices = state.devices.map((d) => (d.id === "pc" ? { ...d, locked: true } : d));
  if (params.has("solo")) {
    state.devices = state.devices.filter((d) => d.id === "local");
    state.layout = { displays: state.layout.displays.filter((d) => d.id.device === "local") };
  }
  const stateListeners = new Set<(s: StateView) => void>();
  const noticeListeners = new Set<(m: string) => void>();
  const set = (next: Partial<StateView>) => {
    state = { ...state, ...next, seq: state.seq + 1 };
    stateListeners.forEach((cb) => cb(structuredClone(state)));
  };
  const notice = (m: string) => noticeListeners.forEach((cb) => cb(m));
  const progressListeners = new Set<(p: UpdateProgress) => void>();
  // ?autostart-error：看开机启动开关失败时的提示。
  let autostart = false;
  // ?update=deb / pacman / manual：看 Linux 上几种安装方式的更新提示。
  const kindParam = params.get("update");
  const kind = kindParam === "deb" || kindParam === "pacman" || kindParam === "manual" || kindParam === "app_image" ? kindParam : "bundled";
  const mockUpdate = { version: "9.9.9", current: pkg.version, notes: t("（浏览器预览）示例更新说明：\n- 修复断网后偶尔卡键\n- 布局图支持缩放", "(Browser preview) Sample release notes:\n- Fixed keys occasionally sticking after the network drops\n- The layout map can be zoomed"), date: "2026-11-09", kind, manual: kind === "manual" } as const;

  return {
    getState: async () => structuredClone(state),
    setDeviceName: async (name) => {
      const n = name.trim() || t("本机（浏览器预览）", "This computer (browser preview)");
      set({ local: { ...state.local, name: n }, devices: state.devices.map((d) => (d.id === "local" ? { ...d, name: n } : d)) });
    },
    finishOnboarding: async () => set({ onboarded: true }),
    updateSettings: async (settings) => set({
      settings,
      lang: resolveLang(settings.language),
      ...(settings.sharing_paused ? {
        controlled_by: null,
        devices: state.devices.map((d) => ({ ...d, active: d.id === state.local.id, has_input: d.id === state.local.id })),
        file_offer: null,
        transfers: state.transfers.map((x) => x.status === "running" ? { ...x, status: "canceled" as const } : x),
      } : {}),
    }),
    setLocked: async (locked) => set({
      locked,
      ...(locked ? { devices: state.devices.map((d) => ({ ...d, active: d.id === state.local.id, has_input: d.id === state.local.id })) } : {}),
    }),
    setDevicePaused: async (device, paused) =>
      set({ devices: state.devices.map((d) => (d.id === device ? { ...d, paused } : d)) }),
    wakeDevice: async () => {},
    switchToDevice: async (device) =>
      set({ devices: state.devices.map((d) => ({ ...d, active: d.id === device, has_input: d.id === device, can_switch: d.id !== device && (d.status === "connected" || d.status === "local") })) }),
    setHotkeysSuspended: async () => {},
    openDownloadPage: async () => notice(t("（浏览器预览）这里会用浏览器打开下载页", "(Browser preview) This would open the download page in your browser")),
    retryAuthorization: async () => set({ auth_denied: [], auth_prompt: { kind: "capture", seconds_left: 60 } }),
    moveDevice: async (device, dx, dy) =>
      set({
        layout: {
          displays: state.layout.displays.map((d) =>
            d.id.device === device ? { ...d, rect: { ...d.rect, x: Math.round(d.rect.x + dx), y: Math.round(d.rect.y + dy) } } : d,
          ),
        },
      }),
    pairWith: async (device) => {
      const n = state.nearby.find((d) => d.id === device);
      if (!n) return;
      set({
        pairings: [{ id: n.id, name: n.name, os: n.os, code: "482 913", outgoing: true, local_confirmed: false, remote_confirmed: false }],
      });
    },
    respondPairing: async (device, accept) => {
      const p = state.pairings.find((x) => x.id === device);
      if (!p) return;
      if (!accept) {
        set({ pairings: [] });
        return;
      }
      set({ pairings: [{ ...p, local_confirmed: true }] });
      setTimeout(() => {
        const right = Math.max(...state.layout.displays.map((d) => d.rect.x + d.rect.width));
        set({
          pairings: [],
          nearby: state.nearby.filter((d) => d.id !== device),
          devices: [...state.devices, { id: p.id, name: p.name, os: p.os, status: "connected", manual: false, active: false, has_input: false, paused: false, remote_paused: false, can_wake: true, locked: false, can_switch: true, can_send_keys: true, latency_ms: 2, latency_level: "good", problem: null }],
          layout: {
            displays: [
              ...state.layout.displays,
              { id: { device: p.id, local: "0" }, name: "Studio Display", rect: { x: right, y: 0, width: 2560, height: 1440 }, scale: 2, native: [5120, 2880] },
            ],
          },
        });
        notice(t(`已与「${p.name}」配对，之后两台电脑会自动连接。`, `Paired with "${p.name}". The two computers will connect automatically from now on.`));
      }, 900);
    },
    connectDevice: async (device) =>
      set({ devices: state.devices.map((d) => (d.id === device ? { ...d, status: "connected", manual: false, can_switch: true, can_send_keys: true, problem: null } : d)) }),
    removeDevice: async (device) =>
      set({
        devices: state.devices.filter((d) => d.id !== device),
        layout: { displays: state.layout.displays.filter((d) => d.id.device !== device) },
        settings: {
          ...state.settings,
          hotkeys: {
            ...state.settings.hotkeys,
            devices: state.settings.hotkeys.devices.filter((d) => d.device !== device),
            mappings: state.settings.hotkeys.mappings.filter((m) => m.device !== device),
          },
        },
      }),
    requestPermission: async (kind) => {
      set({ permissions: state.permissions.map((p) => (p.kind === kind ? { ...p, state: "granted" } : p)) });
    },
    openPermissionSettings: async () => notice(t("（浏览器预览）这里会打开系统设置", "(Browser preview) This would open System Settings")),
    openLogs: async () => notice(t("（浏览器预览）这里会打开日志文件夹", "(Browser preview) This would open the log folder")),
    openDataDir: async () => notice(t("（浏览器预览）这里会打开数据目录", "(Browser preview) This would open the data folder")),
    checkUpdate: () => new Promise((resolve) => setTimeout(() => resolve(mockUpdate), 600)),
    installUpdate: () =>
      new Promise((_, reject) => {
        const total = 12_000_000;
        let downloaded = 0;
        const timer = setInterval(() => {
          downloaded = Math.min(total, downloaded + 1_500_000);
          progressListeners.forEach((cb) => cb({ downloaded, total }));
          if (downloaded >= total) {
            clearInterval(timer);
            reject({ message: t("（浏览器预览）这里会安装更新并重新打开流界", "(Browser preview) This would install the update and reopen FlowAcross"), restart: false });
          }
        }, 250);
      }),
    restartApp: async () => notice(t("（浏览器预览）这里会重新打开流界", "(Browser preview) This would reopen FlowAcross")),
    setLowLatency: async (enabled) => {
      await new Promise((r) => setTimeout(r, 500));
      const connected = state.devices.some((d) => d.status === "connected");
      set({
        settings: { ...state.settings, low_latency: enabled },
        low_latency: { supported: true, installed: state.low_latency.installed || enabled, active: enabled && connected },
      });
    },
    removeLowLatency: async () =>
      set({ settings: { ...state.settings, low_latency: false }, low_latency: { supported: true, installed: false, active: false } }),
    acceptFiles: async () => {
      const offer = state.file_offer;
      if (!offer) return;
      const id = Date.now();
      set({
        file_offer: null,
        transfers: [
          { id, peer: offer.peer, peer_name: offer.peer_name, incoming: true, label: offer.label, done: 0, total: offer.bytes, status: "running", error: null, pasteable: false },
          ...state.transfers,
        ],
      });
      const timer = setInterval(() => {
        const cur = state.transfers.find((x) => x.id === id);
        if (!cur || cur.status !== "running") return clearInterval(timer);
        const done = Math.min(cur.total, cur.done + cur.total / 12);
        const finished = done >= cur.total;
        set({ transfers: state.transfers.map((x) => (x.id === id ? { ...x, done, status: finished ? "done" : "running", pasteable: finished } : x)) });
        if (finished) {
          clearInterval(timer);
          notice(t(`已收到「${cur.peer_name}」的「${cur.label}」，可以直接粘贴。`, `Received "${cur.label}" from "${cur.peer_name}". You can paste it now.`));
        }
      }, 250);
    },
    cancelTransfer: async (id) =>
      set({ transfers: state.transfers.map((x) => (x.id === id && x.status === "running" ? { ...x, status: "canceled" } : x)) }),
    dismissTransfer: async (id) => set({ transfers: state.transfers.filter((x) => x.id !== id || x.status === "running") }),
    openReceivedFiles: async () => notice(t("（浏览器预览）这里会打开下载文件夹里的「流界」", "(Browser preview) This would open the \"流界\" folder in Downloads")),
    dismissConfigWarning: async () => set({ config_warning: null }),
    getAutostart: async () => autostart,
    setAutostart: async (enabled) => {
      await new Promise((r) => setTimeout(r, 300));
      if (params.has("autostart-error")) {
        throw t("（浏览器预览）开启开机启动失败（拒绝访问）。可能是安全软件拦截了修改启动项，请在安全软件里放行流界，或打开「任务管理器 › 启动应用」手动设置 FlowAcross。", "(Browser preview) Couldn't turn on start at login (access denied). Security software may have blocked the change to startup items. Allow FlowAcross in your security software, or open Task Manager › Startup apps and set FlowAcross manually.");
      }
      autostart = enabled;
      return autostart;
    },
    // 每次订阅包一层新函数：React 开发模式会"订阅-退订-再订阅"同一个回调，直接存回调会被误删。
    onState: async (cb) => {
      const h = (st: StateView) => cb(st);
      stateListeners.add(h);
      return () => stateListeners.delete(h);
    },
    // 浏览器预览里进度随完整状态一起推。
    onTransfers: async () => () => {},
    onNotice: async (cb) => {
      const h = (m: string) => cb(m);
      noticeListeners.add(h);
      return () => noticeListeners.delete(h);
    },
    // 浏览器预览里不会自动推送新版本，在设置页点「检查更新」即可看到示例。
    onUpdateAvailable: async () => () => {},
    onUpdateProgress: async (cb) => {
      const h = (p: UpdateProgress) => cb(p);
      progressListeners.add(h);
      return () => progressListeners.delete(h);
    },
  };
}
