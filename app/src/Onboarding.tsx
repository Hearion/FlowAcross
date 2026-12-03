import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { api } from "./api";
import { isEn, t } from "./i18n";
import { NearbyList, OS_TEXT, PermissionList, Scanning } from "./Dialogs";
import type { StateView } from "./types";
import { CheckIcon, CursorIcon, Logo, OsIcon, motion } from "./ui";

const STEPS = [t("命名设备", "Name"), t("系统权限", "Permissions"), t("发现配对", "Pair")] as const;

export function Onboarding({ state }: { state: StateView }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(state.local.name);
  const allGranted = state.permissions.every((p) => p.state === "granted" || p.state === "not_applicable");
  const screens = state.layout.displays.filter((d) => d.id.device === state.local.id).length;

  const next = async () => {
    if (step === 0) await api.setDeviceName(name);
    if (step < STEPS.length - 1) setStep(step + 1);
    else await api.finishOnboarding();
  };
  const skip = async () => {
    if (step === 0) await api.setDeviceName(name);
    await api.finishOnboarding();
  };

  // 换步骤时内容从前进的方向滑进来，当前步骤的圆点弹一下。
  const content = useRef<HTMLDivElement>(null);
  const markers = useRef<HTMLOListElement>(null);
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    const forward = step > shown.current;
    shown.current = step;
    motion(content.current, [{ opacity: 0.72, transform: `translateX(${forward ? 12 : -12}px)` }, { opacity: 1, transform: "none" }], 235);
    motion(markers.current?.querySelector('[aria-current="step"] > span'), [{ transform: "scale(.88)" }, { transform: "scale(1)" }], 215);
  }, [step]);

  return (
    <div className="fa-onboarding">
      <div className="fa-onboarding-visual fa-canvas-grid" data-tauri-drag-region>
        <div className="fa-onboarding-brand" data-tauri-drag-region>
          <Logo size={30} />
          <span>
            {!isEn() && "流界 "}
            <span className="fa-onboarding-wordmark">FlowAcross</span>
          </span>
        </div>

        {/* 演示：光标从这台电脑滑过接缝，进入另一台。只在打开时播放一次。 */}
        <div className="fa-onboarding-illustration" aria-hidden="true">
          <div className="fa-onboarding-screen local">
            <div>
              <span>{t("本机", "This computer")}</span>
              <OsIcon os={state.local.os} size={12} />
            </div>
            <strong>{name.trim() || t("这台电脑", "This computer")}</strong>
          </div>
          <div className="fa-onboarding-seam" />
          <div className="fa-onboarding-screen remote">
            <div>
              <span>{t("相邻电脑", "Next to it")}</span>
              <OsIcon os={state.local.os === "MacOs" ? "Windows" : "MacOs"} size={12} />
            </div>
            <strong>{t("另一台电脑", "Another computer")}</strong>
          </div>
          <div className="fa-onboarding-cursor">
            <CursorIcon size={20} />
          </div>
        </div>

        <div className="fa-onboarding-pitch">
          <p className="fa-onboarding-hero">
            {t("一套键鼠，", "One keyboard and mouse,")}
            <br />
            {t("自由跨屏", "every screen")}
          </p>
          <p>
            {t(
              "把显示器按实际位置排好，光标越过屏幕边缘即可切换电脑。局域网加密直连，无需账号。",
              "Arrange your displays the way they sit on your desk, then move the pointer past a screen edge to switch computers. Encrypted and direct over your local network, no account needed.",
            )}
          </p>
        </div>
      </div>

      <div className="fa-onboarding-form">
        <div>
          <ol className="fa-onboarding-steps" aria-label={t("首次设置进度", "Setup progress")} ref={markers}>
            {STEPS.map((s, i) => (
              <Fragment key={s}>
                <li className={i < step ? "done" : ""} aria-current={i === step ? "step" : undefined}>
                  <span>{i < step ? <CheckIcon /> : i + 1}</span>
                  {s}
                </li>
                {i < STEPS.length - 1 && <i className={i < step ? "done" : ""} aria-hidden="true" />}
              </Fragment>
            ))}
          </ol>

          <div ref={content}>
            {step === 0 && (
              <section className="fa-onboarding-step">
                <header>
                  <h1 className="fa-secondary-title">{t("给这台电脑起个名字", "Name this computer")}</h1>
                  <p>{t("同一局域网下的其他电脑会通过这个名字识别并配对，之后可以在设置里更改。", "Other computers on your local network will see this name when pairing. You can change it later in Settings.")}</p>
                </header>
                <label className="fa-field">
                  <span>{t("设备名称", "Device name")}</span>
                  <span className="fa-text-field large">
                    <input
                      autoFocus
                      value={name}
                      maxLength={40}
                      onChange={(e) => setName(e.target.value)}
                      // 输入法用回车上屏时不算（WebKit 这时报的 isComposing 是 false，只能看 keyCode 229）。
                      onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && next()}
                    />
                  </span>
                </label>
                <div className="fa-fact-card">
                  <span>{t("本机系统环境", "This computer")}</span>
                  <span>
                    <OsIcon os={state.local.os} size={13} /> {OS_TEXT[state.local.os]}
                    {screens > 0 && t(` · ${screens} 块显示器`, ` · ${screens} display${screens === 1 ? "" : "s"}`)}
                  </span>
                </div>
              </section>
            )}

            {step === 1 && (
              <section className="fa-onboarding-step">
                <header>
                  <h1 className="fa-secondary-title">{t("授予系统控制权限", "Grant system permissions")}</h1>
                  <p>
                    {t(
                      "流界需要这些权限才能在电脑之间传递键盘和鼠标，数据只在局域网里传输。授权后如果状态没有变化，重新打开流界即可。",
                      "FlowAcross needs these permissions to pass your keyboard and mouse between computers. Data stays on your local network. If the status doesn't change after you grant them, reopen FlowAcross.",
                    )}
                  </p>
                </header>
                <PermissionList permissions={state.permissions} hint={state.permission_hint} />
              </section>
            )}

            {step === 2 && (
              <section className="fa-onboarding-step">
                <header>
                  <h1 className="fa-secondary-title">{t("连接附近的电脑", "Connect a nearby computer")}</h1>
                  <p>{t("在另一台电脑上打开流界，它会自动出现在下方。也可以先进入主界面，稍后再点「添加设备」。", 'Open FlowAcross on another computer and it will appear below. You can also go to the main window now and click "Add device" later.')}</p>
                </header>
                <NearbyList nearby={state.nearby} />
                <Scanning>{t("持续查找局域网中的流界设备…", "Still looking for FlowAcross devices on your network…")}</Scanning>
              </section>
            )}
          </div>
        </div>

        <div className="fa-onboarding-actions">
          <button className={`fa-button ${step === 0 ? "fa-invisible" : ""}`} onClick={() => setStep(step - 1)}>
            {t("上一步", "Back")}
          </button>
          <div>
            {step < STEPS.length - 1 && (
              <button className="fa-button ghost" onClick={skip}>
                {t("跳过引导", "Skip setup")}
              </button>
            )}
            <button className="fa-button primary" onClick={next}>
              {step === STEPS.length - 1 ? t("进入流界", "Open FlowAcross") : step === 1 && !allGranted ? t("稍后再说", "Not now") : t("下一步", "Next")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
