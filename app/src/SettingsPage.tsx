import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { PermissionList } from "./Dialogs";
import { AutoLockSetting, CrossScreenSettings, SettingRow, useDeviceNameInput } from "./SettingsControls";
import type { Settings, StateView } from "./types";
import { setTheme, useTheme, type Theme } from "./theme";
import { Logo, Segmented, Tip, Toggle, usePageMotion } from "./ui";
import { ProgressBar, installNote, type Updater } from "./Updater";

export type SettingsSection = "general" | "crossing" | "permissions" | "updates" | "about";

const NAV: { id: SettingsSection; label: string }[] = [
  { id: "general", label: "通用" },
  { id: "crossing", label: "跨屏与键鼠" },
  { id: "permissions", label: "系统权限" },
  { id: "updates", label: "软件更新" },
  { id: "about", label: "关于" },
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
      <nav aria-label="设置分类" className="fa-settings-nav">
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
              <h1 className="fa-secondary-title">通用</h1>
              <Panel>
                <NameSetting current={state.local.name} />
                <ThemeSetting />
                <AutostartSetting mac={state.local.os === "MacOs"} />
                <SettingRow
                  title="保持屏幕常亮"
                  desc={state.keep_awake_problem ? `这台电脑上用不了：${state.keep_awake_problem}` : "连着其他电脑时，这台电脑的屏幕不自动熄灭"}
                  danger={!!state.keep_awake_problem}
                >
                  <Toggle
                    label="保持屏幕常亮"
                    checked={state.settings.keep_awake && !state.keep_awake_problem}
                    disabled={!!state.keep_awake_problem}
                    onChange={(v) => update({ keep_awake: v })}
                  />
                </SettingRow>
                <SettingRow title="多机同步设备布局" desc="在任意一台电脑上拖动屏幕，其他电脑的布局跟着变（对方需要 0.2.4 或更新版本）">
                  <Toggle label="多机同步设备布局" checked={state.settings.sync_layout} onChange={(v) => update({ sync_layout: v })} />
                </SettingRow>
                {state.local.os === "MacOs" && (
                  <SettingRow
                    title="菜单栏图标显示延迟"
                    desc="菜单栏的流界图标按延迟变色：绿色流畅，橙色一般，红色偏高；没连着或暂停共享时是平常的颜色。鼠标停在图标上可以看到具体延迟，菜单栏的流界菜单里也能开关"
                  >
                    <Toggle label="菜单栏图标显示延迟" checked={state.settings.menu_bar_latency} onChange={(v) => update({ menu_bar_latency: v })} />
                  </SettingRow>
                )}
              </Panel>
              {state.local.os === "MacOs" && (
                <p className="fa-note">
                  开启开机启动后「系统设置 › 通用 › 登录项」里会出现 FlowAcross。如果在那里关掉了它的「允许在后台」，开机时流界不会启动。
                </p>
              )}
            </>
          )}

          {section === "crossing" && (
            <>
              <h1 className="fa-secondary-title">跨屏与键鼠</h1>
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
                <h1 className="fa-secondary-title">系统权限</h1>
                <p className="fa-secondary-lead">
                  流界需要这些权限才能在电脑之间传递键盘和鼠标。点「授权」后如果系统没有弹窗，会直接打开系统设置的对应页面，在列表里打开流界的开关即可。
                </p>
              </div>
              <PermissionList permissions={state.permissions} hint={state.permission_hint} onError={onError} />
              <p className="fa-note">授予「输入监控」后，macOS 可能要求重新打开流界才会生效。设置页回到前台时会自动刷新授权状态。</p>
              <p className="fa-note">
                如果系统设置里流界的开关已经打开，这里仍显示未授权：在系统设置的列表里选中 FlowAcross，点「−」删掉，
                再点「+」重新添加「应用程序」里的 FlowAcross，然后退出并重新打开流界。更新过流界后常会出现这种情况。
              </p>
            </>
          )}

          {section === "updates" && (
            <>
              <h1 className="fa-secondary-title">软件更新</h1>
              <Panel>
                <UpdateStatus version={state.about.version} updater={updater} />
                <SettingRow title="自动检查更新" desc="启动时和之后每隔 6 小时检查一次，有新版本时提示你，不会自动安装">
                  <Toggle label="自动检查更新" checked={state.settings.auto_check_updates} onChange={(v) => update({ auto_check_updates: v })} />
                </SettingRow>
                <SettingRow title="接收测试版" desc="测试版更早拿到新功能和修复，但可能不稳定；关掉后只收到正式版">
                  <Toggle
                    label="接收测试版"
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
              <p className="fa-note">更新时流界会先断开与其他电脑的键鼠共享，安装完成后自动重新打开并重新连接。两台电脑请尽量保持相同版本。</p>
              {state.local.os === "Linux" && (
                <p className="fa-note">
                  Linux 上按安装方式更新：AppImage 直接替换文件；deb 和 Arch 安装包下载并校验签名后交给系统的包管理器安装，这时系统会弹出授权窗口。
                  Sway、Hyprland 等桌面要有 polkit 认证代理在运行才会弹窗。自己编译或别人打包的版本不会自动安装，只提示有新版本。
                </p>
              )}
            </>
          )}

          {section === "about" && (
            <>
              <h1 className="fa-secondary-title">关于流界</h1>
              <section className="fa-panel fa-panel-stack">
                <div className="fa-about-head">
                  <div className="fa-about-logo">
                    <Logo size={36} />
                  </div>
                  <div>
                    <strong>流界 FlowAcross</strong>
                    <small>一套键鼠，自由跨屏 · GPL-3.0-only 开源软件</small>
                  </div>
                </div>
                <dl className="fa-facts">
                  <div>
                    <dt>版本与协议</dt>
                    <dd>
                      {state.about.version}（协议 v{state.about.protocol}）
                    </dd>
                  </div>
                  <div>
                    <dt>监听端口</dt>
                    <dd>UDP {state.port}</dd>
                  </div>
                  <div>
                    <dt>本机加密指纹</dt>
                    <dd className="fa-row-value mono fa-selectable">{state.about.fingerprint}</dd>
                  </div>
                  <div>
                    <dt>数据目录</dt>
                    <dd className="fa-selectable">{state.about.data_dir}</dd>
                  </div>
                </dl>
                <div className="fa-button-row">
                  <button className="fa-button" onClick={() => api.openDataDir()}>
                    打开数据目录
                  </button>
                  <Tip text="遇到连接问题时，把日志文件发给开发者"><button className="fa-button" onClick={() => api.openLogs()}>
                    打开日志文件夹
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

  const status = `登录系统后在后台运行，只显示在${mac ? "菜单栏" : "托盘"}，已配对的电脑自动连上`;
  return (
    <SettingRow title="开机时自动启动" desc={error ?? status} danger={!!error}>
      <Toggle label="开机时自动启动" checked={enabled ?? false} disabled={busy} onChange={toggle} />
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

  let status = "Mac 用 Wi‑Fi 时，跨屏如果每秒卡一下，打开这个开关";
  if (busy) status = "正在等待系统授权…";
  else if (on && ll.active) status = "已关闭 AWDL，断开所有设备后自动恢复";
  else if (on) status = "已开启：有设备连上后关闭 AWDL";

  return (
    <>
      <Panel>
        <SettingRow
          title="macOS 低延迟模式（关闭 AWDL）"
          badge={on && ll.active && !busy && !error ? <span className="fa-badge ok">生效中</span> : undefined}
          desc={error ?? status}
          danger={!!error}
        >
          <Toggle label="macOS 低延迟模式" checked={on} disabled={busy} onChange={(v) => run(api.setLowLatency(v))} />
        </SettingRow>
        {ll.installed && (
          <SettingRow title="后台服务" desc="已安装。不用低延迟模式时可以移除，需要管理员授权">
            <button className="fa-button" disabled={busy} onClick={() => run(api.removeLowLatency())}>
              移除
            </button>
          </SettingRow>
        )}
      </Panel>
      <p className="fa-note">
        Mac 的 AWDL（隔空投送、接力、通用控制、随航用的点对点 Wi‑Fi）大约每半秒切换一次信道，网络会停顿几十到上百毫秒。
        开启后，有电脑连着时流界会关闭 AWDL，这期间上述功能不可用；全部断开、关闭开关或退出流界后自动恢复。
        第一次开启需要输入一次 Mac 的密码，用来安装一个很小的后台服务。Mac 接有线网络时不需要开启。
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
      status = "正在检查更新…";
      break;
    case "latest":
      status = "已是最新版本";
      break;
    case "available":
      status = `新版本 ${info?.version} ${info?.manual ? "已发布" : "可以安装"}${info?.date ? `（${info.date} 发布）` : ""}`;
      break;
    case "downloading":
      status = `正在下载 ${info?.version}${progress !== null ? `（${Math.round(progress * 100)}%）` : "…"}`;
      break;
    case "installing":
      status = "正在安装，完成后流界会自动重新打开";
      break;
    case "error":
      status = error ?? "更新失败";
      break;
    default:
      status = import.meta.env.DEV ? "开发版" : "";
  }

  let action = (
    <button className="fa-button" onClick={updater.check} disabled={busy}>
      {phase === "checking" ? "检查中…" : "检查更新"}
    </button>
  );
  // 只在查到了新版本时显示：检查失败（phase 为 error）时要留着「检查更新」按钮可以重试。
  if (info?.manual && phase === "available") {
    action = (
      <button className="fa-button primary" onClick={() => api.openDownloadPage()}>
        打开下载页
      </button>
    );
  } else if (phase === "available" || (phase === "error" && installFailed && !needsRestart)) {
    action = (
      <button className="fa-button primary" onClick={updater.install}>
        {phase === "error" ? "重试" : "立即更新"}
      </button>
    );
  } else if (needsRestart) {
    action = (
      <button className="fa-button primary" onClick={updater.restart}>
        重新打开流界
      </button>
    );
  }

  return (
    <div className="fa-row">
      <div className="fa-row-text">
        <strong>当前版本 {version}</strong>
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
  { value: "auto", label: "自动" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

function ThemeSetting() {
  const theme = useTheme();
  return (
    <SettingRow title="外观" desc="自动时跟随系统的浅色 / 深色">
      <Segmented label="外观" value={theme} options={THEMES} onChange={setTheme} />
    </SettingRow>
  );
}

function NameSetting({ current }: { current: string }) {
  const input = useDeviceNameInput(current);
  return (
    <SettingRow title="设备名称" desc="其他电脑会用这个名字找到这台电脑">
      <span className="fa-text-field" style={{ flex: "none", width: 220 }}>
        <input aria-label="设备名称" {...input} />
      </span>
    </SettingRow>
  );
}
