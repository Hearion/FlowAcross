import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { PermissionList } from "./Dialogs";
import { AutoLockSetting, CrossScreenSettings, SettingRow, useDeviceNameInput } from "./SettingsControls";
import { t } from "./i18n";
import type { LanguagePref, Settings, StateView } from "./types";
import { setTheme, useTheme, type Theme } from "./theme";
import { Logo, Segmented, Select, Tip, Toggle, usePageMotion } from "./ui";
import { ProgressBar, installNote, type Updater } from "./Updater";

export type SettingsSection = "general" | "crossing" | "permissions" | "updates" | "about";

const NAV: { id: SettingsSection; label: string }[] = [
  { id: "general", label: t("通用", "General") },
  { id: "crossing", label: t("跨屏与键鼠", "Crossing & input") },
  { id: "permissions", label: t("系统权限", "Permissions") },
  { id: "updates", label: t("软件更新", "Software update") },
  { id: "about", label: t("关于", "About") },
];
const ORDER = NAV.map((n) => n.id);

interface Props {
  state: StateView;
  updater: Updater;
  section: SettingsSection;
  onSection: (s: SettingsSection) => void;
  /** 操作失败时显示原因。 */
  onError: (msg: string) => void;
}

export function SettingsPage({ state, updater, section, onSection, onError }: Props) {
  const update = (patch: Partial<Settings>) => api.updateSettings({ ...state.settings, ...patch });
  const missing = state.permissions.filter((p) => p.state !== "granted" && p.state !== "not_applicable").length;
  const content = useRef<HTMLDivElement>(null);
  usePageMotion(content, section, ORDER, 7, 190);

  return (
    <div className="fa-settings-layout">
      <nav aria-label={t("设置分类", "Settings sections")} className="fa-settings-nav">
        {NAV.map((n) => (
          <button key={n.id} aria-current={section === n.id ? "page" : undefined} onClick={() => onSection(n.id)}>
            <span>{n.label}</span>
            {n.id === "permissions" && missing > 0 && <span className="fa-settings-nav-badge">{missing}</span>}
          </button>
        ))}
      </nav>

      <main className="fa-secondary-page fa-settings-page fa-scroll">
        <div className="fa-secondary-content" ref={content}>
          {section === "general" && (
            <>
              <h1 className="fa-secondary-title">{t("通用", "General")}</h1>
              <Panel>
                <NameSetting current={state.local.name} />
                <ThemeSetting />
                <LanguageSetting value={state.settings.language} onChange={(language) => update({ language })} />
                <AutostartSetting mac={state.local.os === "MacOs"} />
                <SettingRow
                  title={t("保持屏幕常亮", "Keep screen awake")}
                  desc={state.keep_awake_problem ? t(`这台电脑上用不了：${state.keep_awake_problem}`, `Not available on this computer: ${state.keep_awake_problem}`) : t("连着其他电脑时，这台电脑的屏幕不自动熄灭", "Keeps this computer's screen on while other computers are connected")}
                  danger={!!state.keep_awake_problem}
                >
                  <Toggle
                    label={t("保持屏幕常亮", "Keep screen awake")}
                    checked={state.settings.keep_awake && !state.keep_awake_problem}
                    disabled={!!state.keep_awake_problem}
                    onChange={(v) => update({ keep_awake: v })}
                  />
                </SettingRow>
                <SettingRow title={t("多机同步设备布局", "Sync device layout across computers")} desc={t("在任意一台电脑上拖动屏幕，其他电脑的布局跟着变（对方需要 0.2.4 或更新版本）", "Drag screens on any computer and the layout updates on the others (they need version 0.2.4 or later)")}>
                  <Toggle label={t("多机同步设备布局", "Sync device layout across computers")} checked={state.settings.sync_layout} onChange={(v) => update({ sync_layout: v })} />
                </SettingRow>
                {state.local.os === "MacOs" && (
                  <SettingRow
                    title={t("菜单栏图标显示延迟", "Show latency in menu bar icon")}
                    desc={t("菜单栏的流界图标按延迟变色：绿色流畅，橙色一般，红色偏高；没连着或暂停共享时是平常的颜色。鼠标停在图标上可以看到具体延迟，菜单栏的流界菜单里也能开关", "The FlowAcross menu bar icon changes color with latency: green is good, orange is fair, red is high. It keeps its normal color when nothing is connected or sharing is paused. Hover over the icon to see the exact latency. You can also turn this on or off in the FlowAcross menu in the menu bar")}
                  >
                    <Toggle label={t("菜单栏图标显示延迟", "Show latency in menu bar icon")} checked={state.settings.menu_bar_latency} onChange={(v) => update({ menu_bar_latency: v })} />
                  </SettingRow>
                )}
              </Panel>
              {state.local.os === "MacOs" && (
                <p className="fa-note">
                  {t("开启开机启动后「系统设置 › 通用 › 登录项」里会出现 FlowAcross。如果在那里关掉了它的「允许在后台」，开机时流界不会启动。", "After you turn on start at login, FlowAcross appears in System Settings › General › Login Items. If you turn off \"Allow in the Background\" for it there, FlowAcross won't start at login.")}
                </p>
              )}
            </>
          )}

          {section === "crossing" && (
            <>
              <h1 className="fa-secondary-title">{t("跨屏与键鼠", "Crossing & input")}</h1>
              <Panel>
                <CrossScreenSettings settings={state.settings} update={update} unsupported={state.unsupported} />
              </Panel>
              {!state.unsupported.auto_lock && (
                <Panel>
                  <AutoLockSetting settings={state.settings} update={update} recent={state.recent_apps} os={state.local.os} />
                </Panel>
              )}
              {state.low_latency.supported && <LowLatencySetting state={state} />}
            </>
          )}

          {section === "permissions" && (
            <>
              <div>
                <h1 className="fa-secondary-title">{t("系统权限", "Permissions")}</h1>
                <p className="fa-secondary-lead">
                  {t("流界需要这些权限才能在电脑之间传递键盘和鼠标。点「授权」后如果系统没有弹窗，会直接打开系统设置的对应页面，在列表里打开流界的开关即可。", "FlowAcross needs these permissions to pass the keyboard and mouse between computers. If the system doesn't show a prompt after you click \"Authorize\", the matching page in System Settings opens instead; turn on the switch for FlowAcross in the list.")}
                </p>
              </div>
              <PermissionList permissions={state.permissions} hint={state.permission_hint} onError={onError} />
              <p className="fa-note">{t("授予「输入监控」后，macOS 可能要求重新打开流界才会生效。设置页回到前台时会自动刷新授权状态。", "After you grant Input Monitoring, macOS may require you to reopen FlowAcross before it takes effect. The permission status refreshes automatically when this page comes back to the front.")}</p>
              <p className="fa-note">
                {t(
                  "如果系统设置里流界的开关已经打开，这里仍显示未授权：在系统设置的列表里选中 FlowAcross，点「−」删掉， 再点「+」重新添加「应用程序」里的 FlowAcross，然后退出并重新打开流界。更新过流界后常会出现这种情况。",
                  'If the switch for FlowAcross is already on in System Settings but it still shows as not authorized here: select FlowAcross in the list in System Settings and click "−" to remove it, click "+" to add FlowAcross from Applications again, then quit and reopen FlowAcross. This often happens after FlowAcross is updated.',
                )}
              </p>
            </>
          )}

          {section === "updates" && (
            <>
              <h1 className="fa-secondary-title">{t("软件更新", "Software update")}</h1>
              <Panel>
                <UpdateStatus version={state.about.version} updater={updater} />
                <SettingRow title={t("自动检查更新", "Check for updates automatically")} desc={t("启动时和之后每隔 6 小时检查一次，有新版本时提示你，不会自动安装", "Checks at launch and every 6 hours after that. You're told when a new version is available; nothing is installed automatically")}>
                  <Toggle label={t("自动检查更新", "Check for updates automatically")} checked={state.settings.auto_check_updates} onChange={(v) => update({ auto_check_updates: v })} />
                </SettingRow>
                <SettingRow title={t("接收测试版", "Get beta versions")} desc={t("测试版更早拿到新功能和修复，但可能不稳定；关掉后只收到正式版", "Beta versions get new features and fixes sooner but may be unstable. Turn this off to get stable releases only")}>
                  <Toggle
                    label={t("接收测试版", "Get beta versions")}
                    checked={state.settings.beta_updates}
                    onChange={(v) =>
                      // 改完马上按新的设置查一次：打开后立刻能看到测试版，关掉后不再留着测试版的提示。
                      update({ beta_updates: v })
                        .then(() => {
                          if (!["checking", "downloading", "installing"].includes(updater.phase)) updater.check();
                        })
                        .catch((e) => onError(String(e)))
                    }
                  />
                </SettingRow>
              </Panel>
              <p className="fa-note">{t("更新时流界会先断开与其他电脑的键鼠共享，安装完成后自动重新打开并重新连接。两台电脑请尽量保持相同版本。", "During an update, FlowAcross first stops sharing the keyboard and mouse with other computers, then reopens and reconnects automatically once the update is installed. Try to keep both computers on the same version.")}</p>
              {state.local.os === "Linux" && (
                <p className="fa-note">
                  {t(
                    "Linux 上按安装方式更新：AppImage 直接替换文件；deb 和 Arch 安装包下载并校验签名后交给系统的包管理器安装，这时系统会弹出授权窗口。 Sway、Hyprland 等桌面要有 polkit 认证代理在运行才会弹窗。自己编译或别人打包的版本不会自动安装，只提示有新版本。",
                    "On Linux, updates follow how FlowAcross was installed: an AppImage is replaced in place; deb and Arch packages are downloaded, signature-checked, and handed to the system package manager, which shows an authorization prompt. On desktops such as Sway and Hyprland, a polkit authentication agent must be running for the prompt to appear. Builds you compiled yourself or that someone else packaged aren't installed automatically; you're only told that a new version is available.",
                  )}
                </p>
              )}
            </>
          )}

          {section === "about" && (
            <>
              <h1 className="fa-secondary-title">{t("关于流界", "About FlowAcross")}</h1>
              <section className="fa-panel fa-panel-stack">
                <div className="fa-about-head">
                  <div className="fa-about-logo">
                    <Logo size={36} />
                  </div>
                  <div>
                    <strong>{t("流界 FlowAcross", "FlowAcross")}</strong>
                    <small>{t("一套键鼠，自由跨屏 · GPL-3.0-only 开源软件", "One keyboard and mouse across all your screens · Open source under GPL-3.0-only")}</small>
                  </div>
                </div>
                <dl className="fa-facts">
                  <div>
                    <dt>{t("版本与协议", "Version & protocol")}</dt>
                    <dd>
                      {t(`${state.about.version}（协议 v${state.about.protocol}）`, `${state.about.version} (protocol v${state.about.protocol})`)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("监听端口", "Listening port")}</dt>
                    <dd>UDP {state.port}</dd>
                  </div>
                  <div>
                    <dt>{t("本机加密指纹", "This computer's encryption fingerprint")}</dt>
                    <dd className="fa-row-value mono fa-selectable">{state.about.fingerprint}</dd>
                  </div>
                  <div>
                    <dt>{t("数据目录", "Data folder")}</dt>
                    <dd className="fa-selectable">{state.about.data_dir}</dd>
                  </div>
                </dl>
                <div className="fa-button-row">
                  <button className="fa-button" onClick={() => api.openDataDir()}>
                    {t("打开数据目录", "Open data folder")}
                  </button>
                  <Tip text={t("遇到连接问题时，把日志文件发给开发者", "If you run into connection problems, send the log files to the developer")}><button className="fa-button" onClick={() => api.openLogs()}>
                    {t("打开日志文件夹", "Open log folder")}
                  </button></Tip>
                </div>
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <section className="fa-panel">{children}</section>;
}

/** 开机启动：状态每次从系统读取（用户可能在任务管理器或系统设置里改过），窗口回到前台时刷新。 */
function AutostartSetting({ mac }: { mac: boolean }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () =>
      api
        .getAutostart()
        .then((v) => {
          setEnabled(v);
          setError(null);
        })
        .catch((e) => setError(String(e)));
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);

  const toggle = (v: boolean) => {
    setBusy(true);
    setError(null);
    api
      .setAutostart(v)
      .then(setEnabled)
      .catch((e) => {
        setError(String(e));
        // 失败后以系统实际状态为准。
        api.getAutostart().then(setEnabled, () => {});
      })
      .finally(() => setBusy(false));
  };

  const status = t(
    `登录系统后在后台运行，只显示在${mac ? "菜单栏" : "托盘"}，已配对的电脑自动连上`,
    `Runs in the background after you log in, shows only in the ${mac ? "menu bar" : "tray"}, and connects to paired computers automatically`,
  );
  return (
    <SettingRow title={t("开机时自动启动", "Start at login")} desc={error ?? status} danger={!!error}>
      <Toggle label={t("开机时自动启动", "Start at login")} checked={enabled ?? false} disabled={busy} onChange={toggle} />
    </SettingRow>
  );
}

function LowLatencySetting({ state }: { state: StateView }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ll = state.low_latency;
  const on = state.settings.low_latency;

  const run = (p: Promise<void>) => {
    setBusy(true);
    setError(null);
    p.catch((e) => setError(String(e))).finally(() => setBusy(false));
  };

  let status = t("Mac 用 Wi‑Fi 时，跨屏如果每秒卡一下，打开这个开关", "If crossing screens stutters about once a second while the Mac is on Wi‑Fi, turn this on");
  if (busy) status = t("正在等待系统授权…", "Waiting for system authorization…");
  else if (on && ll.active) status = t("已关闭 AWDL，断开所有设备后自动恢复", "AWDL is off. It's restored automatically after all devices disconnect");
  else if (on) status = t("已开启：有设备连上后关闭 AWDL", "On: AWDL turns off once a device connects");

  return (
    <>
      <Panel>
        <SettingRow
          title={t("macOS 低延迟模式（关闭 AWDL）", "macOS Low-latency mode (turns off AWDL)")}
          badge={on && ll.active && !busy && !error ? <span className="fa-badge ok">{t("生效中", "Active")}</span> : undefined}
          desc={error ?? status}
          danger={!!error}
        >
          <Toggle label={t("macOS 低延迟模式", "macOS Low-latency mode")} checked={on} disabled={busy} onChange={(v) => run(api.setLowLatency(v))} />
        </SettingRow>
        {ll.installed && (
          <SettingRow title={t("后台服务", "Background service")} desc={t("已安装。不用低延迟模式时可以移除，需要管理员授权", "Installed. You can remove it if you don't use Low-latency mode; this needs administrator authorization")}>
            <button className="fa-button" disabled={busy} onClick={() => run(api.removeLowLatency())}>
              {t("移除", "Remove")}
            </button>
          </SettingRow>
        )}
      </Panel>
      <p className="fa-note">
        {t(
          "Mac 的 AWDL（隔空投送、接力、通用控制、随航用的点对点 Wi‑Fi）大约每半秒切换一次信道，网络会停顿几十到上百毫秒。 开启后，有电脑连着时流界会关闭 AWDL，这期间上述功能不可用；全部断开、关闭开关或退出流界后自动恢复。 第一次开启需要输入一次 Mac 的密码，用来安装一个很小的后台服务。Mac 接有线网络时不需要开启。",
          "AWDL on the Mac (the peer-to-peer Wi‑Fi behind AirDrop, Handoff, Universal Control, and Sidecar) switches channels about every half second, pausing the network for tens to hundreds of milliseconds. When this is on, FlowAcross turns off AWDL while a computer is connected, and those features are unavailable during that time. AWDL is restored automatically when everything disconnects, you turn this off, or you quit FlowAcross. The first time you turn it on, you enter your Mac password once to install a small background service. You don't need this when the Mac is on a wired network.",
        )}
      </p>
    </>
  );
}

function UpdateStatus({ version, updater }: { version: string; updater: Updater }) {
  const { phase, info, progress, error, needsRestart, installFailed } = updater;
  const busy = phase === "checking" || phase === "downloading" || phase === "installing";

  let status: string;
  switch (phase) {
    case "checking":
      status = t("正在检查更新…", "Checking for updates…");
      break;
    case "latest":
      status = t("已是最新版本", "You're up to date");
      break;
    case "available":
      status = t(
        `新版本 ${info?.version} ${info?.manual ? "已发布" : "可以安装"}${info?.date ? `（${info.date} 发布）` : ""}`,
        `Version ${info?.version} is ${info?.manual ? "available" : "ready to install"}${info?.date ? ` (released ${info.date})` : ""}`,
      );
      break;
    case "downloading":
      status = t(
        `正在下载 ${info?.version}${progress !== null ? `（${Math.round(progress * 100)}%）` : "…"}`,
        `Downloading ${info?.version}${progress !== null ? ` (${Math.round(progress * 100)}%)` : "…"}`,
      );
      break;
    case "installing":
      status = t("正在安装，完成后流界会自动重新打开", "Installing. FlowAcross will reopen automatically when it's done");
      break;
    case "error":
      status = error ?? t("更新失败", "Update failed");
      break;
    default:
      status = import.meta.env.DEV ? t("开发版", "Development build") : "";
  }

  let action = (
    <button className="fa-button" onClick={updater.check} disabled={busy}>
      {phase === "checking" ? t("检查中…", "Checking…") : t("检查更新", "Check for updates")}
    </button>
  );
  // 只在查到了新版本时显示：检查失败（phase 为 error）时要留着「检查更新」按钮可以重试。
  if (info?.manual && phase === "available") {
    action = (
      <button className="fa-button primary" onClick={() => api.openDownloadPage()}>
        {t("打开下载页", "Open download page")}
      </button>
    );
  } else if (phase === "available" || (phase === "error" && installFailed && !needsRestart)) {
    action = (
      <button className="fa-button primary" onClick={updater.install}>
        {phase === "error" ? t("重试", "Retry") : t("立即更新", "Update now")}
      </button>
    );
  } else if (needsRestart) {
    action = (
      <button className="fa-button primary" onClick={updater.restart}>
        {t("重新打开流界", "Reopen FlowAcross")}
      </button>
    );
  }

  return (
    <div className="fa-row">
      <div className="fa-row-text">
        <strong>{t(`当前版本 ${version}`, `Current version ${version}`)}</strong>
        {status && <small className={phase === "error" ? "fa-danger-text" : phase === "latest" ? "fa-ok-text" : undefined}>{status}</small>}
        {phase === "available" && info && installNote(info) && <small>{installNote(info)}</small>}
        {(phase === "downloading" || phase === "installing") && <ProgressBar value={phase === "installing" ? null : progress} />}
      </div>
      {action}
      {info?.notes && (phase === "available" || phase === "downloading") && <pre className="fa-update-notes">{info.notes}</pre>}
    </div>
  );
}

const THEMES: { value: Theme; label: string }[] = [
  { value: "auto", label: t("自动", "Auto") },
  { value: "light", label: t("浅色", "Light") },
  { value: "dark", label: t("深色", "Dark") },
];

function ThemeSetting() {
  const theme = useTheme();
  return (
    <SettingRow title={t("外观", "Appearance")} desc={t("自动时跟随系统的浅色 / 深色", "Auto follows the system's light or dark appearance")}>
      <Segmented label={t("外观", "Appearance")} value={theme} options={THEMES} onChange={setTheme} />
    </SettingRow>
  );
}

function LanguageSetting({ value, onChange }: { value: LanguagePref; onChange: (v: LanguagePref) => void }) {
  // 语言名用它自己的写法，看不懂当前语言的人也认得出来。
  const options: { value: LanguagePref; label: string }[] = [
    { value: "auto", label: t("跟随系统", "System default") },
    { value: "zh", label: "简体中文" },
    { value: "en", label: "English" },
  ];
  return (
    <SettingRow title={t("语言", "Language")} desc={t("跟随系统时，中文系统显示中文，其他语言显示英文", "System default shows Chinese on a Chinese system and English otherwise")}>
      <Select label={t("语言", "Language")} value={value} options={options} onChange={onChange} style={{ width: 160 }} />
    </SettingRow>
  );
}

function NameSetting({ current }: { current: string }) {
  const input = useDeviceNameInput(current);
  return (
    <SettingRow title={t("设备名称", "Device name")} desc={t("其他电脑会用这个名字找到这台电脑", "Other computers find this computer by this name")}>
      <span className="fa-text-field" style={{ flex: "none", width: 220 }}>
        <input aria-label={t("设备名称", "Device name")} {...input} />
      </span>
    </SettingRow>
  );
}
