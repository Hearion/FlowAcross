import { useCallback, useEffect, useState } from "react";
import { Progress } from "radix-ui";
import { api } from "./api";
import { t } from "./i18n";
import type { UpdateError, UpdateInfo } from "./types";
import { Appear, InfoIcon, WarnIcon } from "./ui";

export type UpdatePhase = "idle" | "checking" | "latest" | "available" | "downloading" | "installing" | "error";

export interface Updater {
  phase: UpdatePhase;
  info: UpdateInfo | null;
  /** 下载进度 0–1；不知道总大小时为 null。 */
  progress: number | null;
  error: string | null;
  /** 失败发生在下载安装阶段（而不是检查阶段）。 */
  installFailed: boolean;
  /** 引擎已关闭，需要重新打开流界。 */
  needsRestart: boolean;
  /** 用户在主界面点了「稍后」。 */
  dismissed: boolean;
  check(): void;
  install(): void;
  restart(): void;
  dismiss(): void;
}

function errorText(e: unknown): UpdateError {
  if (e && typeof e === "object" && "message" in e) return e as UpdateError;
  return { message: String(e), restart: false };
}

/** 更新状态放在 App 里，主界面横幅和设置页共用同一份。 */
export function useUpdater(): Updater {
  const [phase, setPhase] = useState<UpdatePhase>("idle");
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsRestart, setNeedsRestart] = useState(false);
  const [installFailed, setInstallFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const unsubs = [
      api.onUpdateAvailable((u) => {
        setInfo(u);
        setDismissed(false);
        setPhase((p) => (p === "idle" || p === "latest" || p === "error" ? "available" : p));
      }),
      api.onUpdateProgress((p) => setProgress(p.total ? p.downloaded / p.total : null)),
    ];
    return () => unsubs.forEach((p) => p.then((f) => f()));
  }, []);

  const check = useCallback(() => {
    setPhase("checking");
    setError(null);
    setInstallFailed(false);
    api
      .checkUpdate()
      .then((u) => {
        setInfo(u);
        setDismissed(false);
        setPhase(u ? "available" : "latest");
      })
      .catch((e) => {
        setError(String(e));
        setPhase("error");
      });
  }, []);

  const install = useCallback(() => {
    setPhase("downloading");
    setProgress(0);
    setError(null);
    api
      .installUpdate()
      // 正常情况下程序会直接重新打开，走不到这里。
      .then(() => setPhase("installing"))
      .catch((e) => {
        const err = errorText(e);
        setError(err.message);
        setNeedsRestart(err.restart);
        setInstallFailed(true);
        setDismissed(false);
        setPhase("error");
      });
  }, []);

  return {
    phase,
    info,
    progress,
    error,
    installFailed,
    needsRestart,
    dismissed,
    check,
    install,
    restart: () => void api.restartApp(),
    dismiss: () => setDismissed(true),
  };
}

/** 这种安装方式下，点「立即更新」之后会发生什么（没什么特别的时返回 null）。 */
export function installNote(info: UpdateInfo): string | null {
  switch (info.kind) {
    case "deb":
    case "pacman":
      return t(
        "由系统的包管理器安装：下载完成后系统会弹出授权窗口，输入密码即可。取消的话流界照常运行。",
        "Installed by the system package manager: after the download, the system will ask for authorization. Enter your password to continue. If you cancel, FlowAcross keeps running as usual.",
      );
    case "manual":
      return t(
        "这份流界不是用官方安装包装的，不能自动安装。请到下载页下载新版本。",
        "This copy of FlowAcross wasn't installed from an official package, so it can't update automatically. Get the new version from the download page.",
      );
    default:
      return null;
  }
}

export function ProgressBar({ value, label = t("进度", "Progress") }: { value: number | null; label?: string }) {
  return (
    <Progress.Root className={`fa-transfer-track ${value === null ? "indeterminate" : ""}`} value={value === null ? null : Math.round(value * 100)} aria-label={label}>
      <Progress.Indicator className="fa-transfer-fill" style={value === null ? undefined : { transform: `scaleX(${value})` }} />
    </Progress.Root>
  );
}

/** 主界面顶部的更新横幅：有新版本、下载中、失败时显示。 */
export function UpdateBanner({ updater }: { updater: Updater }) {
  const { phase, info, progress, error, installFailed, needsRestart, dismissed } = updater;

  if (phase === "available" && info && !dismissed) {
    return (
      <Appear motion="down" className="fa-notice info" role="status">
        <span className="fa-notice-icon">
          <InfoIcon />
        </span>
        <span className="fa-notice-text">
          {t(`流界 ${info.version} 已发布。`, `FlowAcross ${info.version} is available. `)}
          {installNote(info) ?? t("更新时会先断开键鼠共享，安装完成后自动重新打开。", "Updating disconnects keyboard and mouse sharing first, then reopens FlowAcross when the install finishes.")}
        </span>
        <span className="fa-notice-actions">
          <button className="fa-button" onClick={updater.dismiss}>
            {t("稍后", "Later")}
          </button>
          {info.manual ? (
            <button className="fa-button primary" onClick={() => api.openDownloadPage()}>
              {t("打开下载页", "Open download page")}
            </button>
          ) : (
            <button className="fa-button primary" onClick={updater.install}>
              {t("立即更新", "Update now")}
            </button>
          )}
        </span>
      </Appear>
    );
  }
  if (phase === "downloading" || phase === "installing") {
    return (
      <Appear motion="down" className="fa-notice info" role="status">
        <span className="fa-notice-icon">
          <InfoIcon />
        </span>
        <span className="fa-notice-text">
          {phase === "installing"
            ? t("正在安装更新…", "Installing update…")
            : t(
                `正在下载流界 ${info?.version ?? ""}${progress !== null ? `（${Math.round(progress * 100)}%）` : "…"}`,
                `Downloading FlowAcross ${info?.version ?? ""}${progress !== null ? ` (${Math.round(progress * 100)}%)` : "…"}`,
              )}
          <ProgressBar value={phase === "installing" ? null : progress} />
        </span>
      </Appear>
    );
  }
  // 引擎已关闭时不允许关掉横幅：必须重新打开流界才能继续使用。
  if (phase === "error" && installFailed && (needsRestart || !dismissed)) {
    return (
      <Appear motion="down" className="fa-notice" role="status">
        <span className="fa-notice-icon">
          <WarnIcon />
        </span>
        <span className="fa-notice-text">{error}</span>
        <span className="fa-notice-actions">
          {!needsRestart && (
            <button className="fa-button" onClick={updater.dismiss}>
              {t("关闭", "Close")}
            </button>
          )}
          <button className="fa-button primary" onClick={needsRestart ? updater.restart : updater.install}>
            {needsRestart ? t("重新打开流界", "Reopen FlowAcross") : t("重试", "Retry")}
          </button>
        </span>
      </Appear>
    );
  }
  return null;
}
