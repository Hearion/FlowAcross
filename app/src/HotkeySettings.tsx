// 「快捷键」页：切到左右相邻的电脑、切到指定的电脑、快捷键映射、Windows 键盘的修饰键。

import { useEffect, useRef, useState } from "react";
import { Toggle as RadixToggle } from "radix-ui";
import { api } from "./api";
import { isEn, t } from "./i18n";
import { TRIGGER_RULE, comboFromEvent, comboLabels, isModifierCode, isTrigger, sameCombo } from "./keys";
import { SettingRow, WinKeysSetting } from "./SettingsControls";
import type { DeviceView, Hotkeys, KeyCombo, KeyMapping, Settings, StateView } from "./types";
import { CheckIcon, Kbd, PlusIcon, Select, Tip, isMac } from "./ui";

/** 一组按键的键帽。`mac`：按哪个系统的习惯写修饰键（默认手边这台电脑）。 */
export function ComboKeys({ combo, mac = isMac }: { combo: KeyCombo; mac?: boolean }) {
  return (
    <span className="fa-keys">
      {comboLabels(combo, mac).map((k, i) => (
        <Kbd key={i}>{k}</Kbd>
      ))}
    </span>
  );
}

interface RecorderProps {
  value: KeyCombo | null;
  /** `null`：清除。 */
  onChange: (c: KeyCombo | null) => void;
  /** 触发键要带修饰键、不能和别的快捷键重复；发送的键没有这些限制。 */
  kind: "trigger" | "send";
  /** 这组键已经用在别处时返回用在哪里（只对触发键检查）。 */
  conflict?: (c: KeyCombo) => string | null;
  /** 键帽按哪个系统的习惯显示。 */
  mac?: boolean;
  label: string;
  placeholder?: string;
}

/**
 * 录制一组按键：点一下开始，按下想要的组合键即可；Esc 取消，退格 / Delete 清除。
 * 录制期间通知引擎暂停响应快捷键，否则刚按下的组合键（比如 Ctrl+Alt+→）会直接把键鼠切走。
 */
export function KeyRecorder({ value, onChange, kind, conflict, mac, label, placeholder = t("未设置", "Not set") }: RecorderProps) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 刚录好：边框变绿、右上角打个勾，过一会儿消失。
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    if (!confirmed) return;
    const timer = window.setTimeout(() => setConfirmed(false), 950);
    return () => window.clearTimeout(timer);
  }, [confirmed]);
  // 界面每次收到新状态都会重新渲染、换一批回调：录制中的监听器只认最新的那一批，
  // 不随它们重装（重装一次就会让引擎的快捷键恢复又暂停一次）。
  const button = useRef<HTMLButtonElement>(null);
  const latest = useRef({ value, onChange, conflict });
  latest.current = { value, onChange, conflict };

  useEffect(() => {
    if (!recording) return;
    void api.setHotkeysSuspended(true);
    const onKey = (e: KeyboardEvent) => {
      const { value, onChange, conflict } = latest.current;
      e.preventDefault();
      // 同一个目标上别的监听器（比如另一个还没结束的录制框）也不该再收到这次按键。
      e.stopImmediatePropagation();
      if (e.repeat || isModifierCode(e.code)) return;
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      if (plain && e.code === "Escape") {
        setRecording(false);
        return;
      }
      if (plain && (e.code === "Backspace" || e.code === "Delete") && kind === "trigger") {
        onChange(null);
        setRecording(false);
        return;
      }
      const combo = comboFromEvent(e);
      if (!combo) {
        setError(t("这个键不能用，换一个试试", "This key can't be used. Try another one"));
        return;
      }
      if (kind === "trigger") {
        if (!isTrigger(combo)) {
          setError(TRIGGER_RULE);
          return;
        }
        const used = sameCombo(combo, value) ? null : conflict?.(combo);
        if (used) {
          setError(t(`已经用在「${used}」上了`, `Already used for "${used}"`));
          return;
        }
      }
      onChange(combo);
      setRecording(false);
      setConfirmed(true);
    };
    // 点了别处、或窗口失去焦点（切到别的应用）就结束录制。不能只靠按钮的 blur：macOS 的 WebView 里
    // 点按钮不会让它获得焦点，也就不会有 blur，引擎的快捷键会一直停着。
    const stop = () => setRecording(false);
    const onPointer = (e: PointerEvent) => {
      if (!button.current?.contains(e.target as Node)) stop();
    };
    // 捕获阶段监听：抢在页面上其他快捷键处理之前。
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", stop);
      void api.setHotkeysSuspended(false);
    };
  }, [recording, kind]);

  return (
    <span className="fa-hotkey-wrap">
      <Tip text={recording ? undefined : t("点一下，然后按下想要的键", "Click, then press the keys you want")}>
        <RadixToggle.Root
          ref={button}
          pressed={recording}
          className="fa-hotkey-record"
          data-record-state={recording ? "capturing" : "ready"}
          data-hotkey-confirmed={confirmed && !recording ? "" : undefined}
          aria-label={recording ? t(`${label}，正在录制，按 Esc 取消`, `${label}, recording, press Esc to cancel`) : label}
          onClick={() => {
          setError(null);
          setConfirmed(false);
          setRecording((r) => !r);
        }}
        onBlur={() => setRecording(false)}
      >
        {recording ? (
          <>
            <span className="fa-hotkey-prompt" aria-hidden="true">
              <span className="fa-hotkey-capture-dot" />
              {kind === "trigger" ? t("按下组合键", "Press a key combination") : t("按下要发送的键", "Press the key to send")}
            </span>
            <span className="fa-hotkey-cancel" aria-hidden="true">
              {kind === "trigger" ? t("Esc 取消 · 退格清除", "Esc to cancel · Backspace to clear") : t("Esc 取消", "Esc to cancel")}
            </span>
          </>
        ) : (
          <>
            {value ? <ComboKeys combo={value} mac={mac} /> : <span className="fa-hotkey-empty">{placeholder}</span>}
            <span className="fa-hotkey-confirmed-mark" aria-hidden="true">
              <CheckIcon />
            </span>
          </>
        )}
        </RadixToggle.Root>
      </Tip>
      {recording && error && <small className="fa-danger-text">{error}</small>}
    </span>
  );
}

/** 每个触发键现在用在哪里，用来检查重复。`skip`：正在改的那一项不算。 */
function triggerUses(h: Hotkeys, deviceName: (id: string) => string): { combo: KeyCombo; what: string; slot: string }[] {
  const out: { combo: KeyCombo; what: string; slot: string }[] = [];
  if (h.switch_left) out.push({ combo: h.switch_left, what: t("切到左边的电脑", "Switch to the computer on the left"), slot: "left" });
  if (h.switch_right) out.push({ combo: h.switch_right, what: t("切到右边的电脑", "Switch to the computer on the right"), slot: "right" });
  h.devices.forEach((d) => out.push({ combo: d.combo, what: t(`切到 ${deviceName(d.device)}`, `Switch to ${deviceName(d.device)}`), slot: `device:${d.device}` }));
  h.mappings.forEach((m, i) => out.push({ combo: m.trigger, what: t(`第 ${i + 1} 条映射`, `Mapping ${i + 1}`), slot: `mapping:${i}` }));
  return out;
}

export function HotkeysPage({ state, update: updateSettings }: { state: StateView; update: (patch: Partial<Settings>) => void }) {
  const update = (hotkeys: Hotkeys) => updateSettings({ hotkeys });
  const h = state.settings.hotkeys;
  const name = (id: string) => state.devices.find((d) => d.id === id)?.name ?? t("已移除的电脑", "Removed computer");
  const uses = triggerUses(h, name);
  const conflictFor = (slot: string) => (c: KeyCombo) => uses.find((u) => u.slot !== slot && sameCombo(u.combo, c))?.what ?? null;
  const peers = state.devices.filter((d) => d.status !== "local");
  const macOf = (id: string) => state.devices.find((d) => d.id === id)?.os === "MacOs";

  const setDevice = (device: string, combo: KeyCombo | null) =>
    update({
      ...h,
      devices: [...h.devices.filter((d) => d.device !== device), ...(combo ? [{ device, combo }] : [])],
    });
  const setMapping = (i: number, patch: Partial<KeyMapping>) => update({ ...h, mappings: h.mappings.map((m, j) => (j === i ? { ...m, ...patch } : m)) });

  // 新映射先在本地攒着：触发键和发送的键都录好了才存进设置（引擎会丢掉不完整的）。
  const [draft, setDraft] = useState<{ trigger: KeyCombo | null; send: KeyCombo | null; device: string } | null>(null);
  const draftDevice = draft && peers.some((p) => p.id === draft.device) ? draft.device : (peers[0]?.id ?? "");
  const commitDraft = (next: { trigger: KeyCombo | null; send: KeyCombo | null; device: string }) => {
    if (next.trigger && next.send && next.device) {
      update({ ...h, mappings: [...h.mappings, { trigger: next.trigger, send: next.send, device: next.device }] });
      setDraft(null);
    } else {
      setDraft(next);
    }
  };

  return (
    <main className="fa-secondary-page fa-scroll">
      <div className="fa-secondary-content">
        <header className="fa-secondary-heading">
          <div>
            <h1 className="fa-secondary-title">{t("设备快捷键", "Device shortcuts")}</h1>
            <p className="fa-secondary-lead">{t("点击键帽录制切换设备的组合键，或设置发往其他电脑的按键。这里设置的是这台电脑的键盘。", "Click a keycap to record a shortcut for switching devices, or set up keys to send to other computers. These settings apply to this computer's keyboard.")}</p>
          </div>
        </header>

        {state.unsupported.local_hotkey && (
          <p className="fa-note warn">
            {isEn() ? (
              <>
                This computer uses Wayland, so FlowAcross can't see the keyboard while the keyboard and mouse are on this computer: the shortcuts below
                only work after the keyboard and mouse have switched to another computer (for example, to switch back). To switch away from this
                computer with a shortcut, bind a command in your desktop's own shortcut settings: <code>flowacross --switch right</code> (or{" "}
                <code>left</code>, <code>home</code>, or a device name).
              </>
            ) : (
              <>
                这台电脑用的是 Wayland，键鼠在本机时流界看不到键盘：下面的快捷键只有在键鼠已经切到别的电脑之后才起作用（比如用它切回来）。
                要在本机上用快捷键切出去，可以在桌面自己的快捷键设置里绑一条命令：<code>flowacross --switch right</code>（还可以是 <code>left</code>、<code>home</code> 或设备名称）。
              </>
            )}
          </p>
        )}

        <section className="fa-panel">
          <div className="fa-panel-header">
            <h2 className="fa-panel-title">{t("快速切换", "Quick switch")}</h2>
          </div>
          <SettingRow title={t("切到左侧相邻电脑", "Switch to the computer on the left")} desc={t("按桌面布局里的位置，切到左边最近的一台", "Switches to the nearest computer on the left in the layout")}>
            <KeyRecorder label={t("切到左边的电脑的快捷键", "Shortcut for switching to the computer on the left")} kind="trigger" value={h.switch_left} conflict={conflictFor("left")} onChange={(c) => update({ ...h, switch_left: c })} />
          </SettingRow>
          <SettingRow title={t("切到右侧相邻电脑", "Switch to the computer on the right")} desc={t("按桌面布局里的位置，切到右边最近的一台", "Switches to the nearest computer on the right in the layout")}>
            <KeyRecorder label={t("切到右边的电脑的快捷键", "Shortcut for switching to the computer on the right")} kind="trigger" value={h.switch_right} conflict={conflictFor("right")} onChange={(c) => update({ ...h, switch_right: c })} />
          </SettingRow>
          {state.devices.map((d) => (
            <SettingRow
              key={d.id}
              title={d.status === "local" ? t("回到这台电脑", "Back to this computer") : t(`直达「${d.name}」`, `Go to "${d.name}"`)}
              desc={d.status === "local" ? t("键鼠在别的电脑上时，直接切回来", "Switches straight back when the keyboard and mouse are on another computer") : t("无论在布局的哪一侧，一键直达", "Jumps there in one step, wherever it sits in the layout")}
            >
              <KeyRecorder
                label={t(`切到 ${d.name} 的快捷键`, `Shortcut for switching to ${d.name}`)}
                kind="trigger"
                value={h.devices.find((x) => x.device === d.id)?.combo ?? null}
                conflict={conflictFor(`device:${d.id}`)}
                onChange={(c) => setDevice(d.id, c)}
              />
            </SettingRow>
          ))}
        </section>
        <p className="fa-note">
          {t("快捷键要在键盘所在的这台电脑上设置；键鼠切到别的电脑之后照样能用。暂停共享时不起作用，锁定本机时不能切出去。", "Set shortcuts on the computer the keyboard is attached to; they keep working after the keyboard and mouse switch to another computer. They don't work while sharing is paused, and you can't switch away while locked to this computer.")}
        </p>

        {state.unsupported.local_mapping ? (
          <p className="fa-note warn">
            {t("这台电脑的桌面不支持快捷键映射：键鼠在本机时流界看不到键盘，按了没有反应。别的电脑设置的映射照常可以发到这台电脑。", "This computer's desktop doesn't support key mapping: FlowAcross can't see the keyboard while the keyboard and mouse are on this computer, so pressing the keys does nothing. Mappings set up on other computers can still send keys to this computer.")}
          </p>
        ) : (
          <>
            <section className="fa-panel">
              <div className="fa-panel-header">
                <div>
                  <h2 className="fa-panel-title">{t("快捷键映射", "Key mapping")}</h2>
                  <div className="fa-panel-sub">{t("在本机触发，其他电脑执行，无需切换键鼠。", "Trigger on this computer, run on another, without switching the keyboard and mouse.")}</div>
                </div>
                <button className="fa-button" disabled={peers.length === 0 || !!draft} onClick={() => setDraft({ trigger: null, send: null, device: peers[0]?.id ?? "" })}>
                  <PlusIcon /> {t("添加映射", "Add mapping")}
                </button>
              </div>
              {h.mappings.length === 0 && !draft && (
                <p className="fa-empty-state">{peers.length === 0 ? t("还没有映射。先配对一台电脑，才有地方可发。", "No mappings yet. Pair a computer first so there's somewhere to send keys.") : t("还没有映射。", "No mappings yet.")}</p>
              )}
              {h.mappings.map((m, i) => (
                <MappingRow
                  key={i}
                  peers={peers}
                  target={state.devices.find((d) => d.id === m.device)}
                  trigger={m.trigger}
                  send={m.send}
                  device={m.device}
                  sendMac={macOf(m.device)}
                  conflict={conflictFor(`mapping:${i}`)}
                  onTrigger={(c) => (c ? setMapping(i, { trigger: c }) : update({ ...h, mappings: h.mappings.filter((_, j) => j !== i) }))}
                  onSend={(c) => c && setMapping(i, { send: c })}
                  onDevice={(device) => setMapping(i, { device })}
                  onRemove={() => update({ ...h, mappings: h.mappings.filter((_, j) => j !== i) })}
                />
              ))}
              {draft && (
                <MappingRow
                  peers={peers}
                  target={state.devices.find((d) => d.id === draftDevice)}
                  trigger={draft.trigger}
                  send={draft.send}
                  device={draftDevice}
                  sendMac={macOf(draftDevice)}
                  conflict={conflictFor("draft")}
                  onTrigger={(c) => commitDraft({ ...draft, device: draftDevice, trigger: c })}
                  onSend={(c) => commitDraft({ ...draft, device: draftDevice, send: c })}
                  onDevice={(device) => commitDraft({ ...draft, device })}
                  onRemove={() => setDraft(null)}
                />
              )}
            </section>
            <p className="fa-note">
              {t(
                `比如按 ${isMac ? "⌃ ⌥ S" : "Ctrl + Alt + S"}，让另一台电脑收到 S；对方屏幕熄着时，发一个键过去也能把它点亮。 发过去的是按键的位置，对方照自己的键盘布局和输入法处理；Mac 和 Windows 之间按下面的修饰键设置换算（默认 ⌘ 和 Ctrl 互换）。对方的流界需要 0.2.4 或更新版本；对方没连着、被暂停或版本太旧时，这组键不会被拦下，照常交给当前的电脑。`,
                `For example, press ${isMac ? "⌃ ⌥ S" : "Ctrl + Alt + S"} to send S to another computer. If its screen is off, sending a key also wakes it. What's sent is the key's position; the other computer interprets it with its own keyboard layout and input method. Between Mac and Windows, modifiers are converted using the modifier key settings below (by default ⌘ and Ctrl are swapped). The other computer needs FlowAcross 0.2.4 or later. If it isn't connected, is paused, or runs an older version, the shortcut isn't intercepted and goes to the current computer as usual.`,
              )}
            </p>
            {state.unsupported.local_hotkey && (
              <p className="fa-note">
                {t("Hyprland 上看不到全局键盘，映射的触发键会注册成 Hyprland 自己的全局快捷键（快捷键列表里显示为「流界：快捷键映射 N」），重载配置后会自动重新绑定。目标电脑没连着时不会注册，触发键照常交给原来的去处。", "FlowAcross can't see the global keyboard on Hyprland, so mapping triggers are registered as Hyprland's own global shortcuts (shown in the shortcut list as \"FlowAcross: key mapping N\") and are rebound automatically after the config reloads. They aren't registered while the target computer is disconnected, so the trigger keys go where they normally would.")}
              </p>
            )}
          </>
        )}

        {state.local.os === "MacOs" ? (
          <>
            <section className="fa-panel">
              <WinKeysSetting settings={state.settings} update={updateSettings} />
            </section>
            <p className="fa-note">{t("用 Windows 电脑的键盘控制这台 Mac 时生效，改完立即生效。Mac 控制 Windows 时不受影响，⌘ 始终对应 Ctrl。", "Applies when a Windows computer's keyboard controls this Mac; changes take effect immediately. A Mac controlling Windows isn't affected: ⌘ always maps to Ctrl.")}</p>
          </>
        ) : (
          <p className="fa-note">{t("用这台电脑的键盘控制 Mac 时，Ctrl、Win、Alt 对应 Mac 的哪个键，在 Mac 上的流界里设置（快捷键页的最下面）。", "When this computer's keyboard controls a Mac, which Mac keys Ctrl, Win, and Alt map to is set in FlowAcross on the Mac (at the bottom of the shortcuts page).")}</p>
        )}
      </div>
    </main>
  );
}

function MappingRow({
  peers,
  target,
  trigger,
  send,
  device,
  sendMac,
  conflict,
  onTrigger,
  onSend,
  onDevice,
  onRemove,
}: {
  peers: DeviceView[];
  target: DeviceView | undefined;
  trigger: KeyCombo | null;
  send: KeyCombo | null;
  device: string;
  sendMac: boolean;
  conflict: (c: KeyCombo) => string | null;
  onTrigger: (c: KeyCombo | null) => void;
  onSend: (c: KeyCombo | null) => void;
  onDevice: (id: string) => void;
  onRemove: () => void;
}) {
  // 连着却发不了：对方的版本太旧。没连着时不提示，等它连上再说。
  const tooOld = target?.status === "connected" && !target.can_send_keys;
  return (
    <div className="fa-row tight">
      <div className="fa-mapping-flow">
        <span>{t("本机按下", "On this computer, press")}</span>
        <KeyRecorder label={t("在这台电脑上按下的快捷键", "Shortcut pressed on this computer")} kind="trigger" value={trigger} conflict={conflict} onChange={onTrigger} placeholder={t("点这里录制", "Click to record")} />
        <span className="fa-mapping-arrow" aria-hidden="true">
          →
        </span>
        <span>{t("发送", "send")}</span>
        <KeyRecorder label={t("对方收到的键", "Key the other computer receives")} kind="send" value={send} mac={sendMac} onChange={onSend} placeholder={t("点这里录制", "Click to record")} />
        <span>{t("给", "to")}</span>
        <Select
          label={t("发给哪台电脑", "Computer to send to")}
          value={device}
          options={[...(peers.some((p) => p.id === device) ? [] : [{ value: device, label: t("已移除的电脑", "Removed computer") }]), ...peers.map((p) => ({ value: p.id, label: p.name }))]}
          onChange={onDevice}
        />
      </div>
      <button className="fa-text-button danger" onClick={onRemove}>
        {t("删除", "Delete")}
      </button>
      {tooOld && <small className="fa-danger-text fa-mapping-warning">{t(`「${target?.name}」的流界版本太旧，收不到。把它升级到 0.2.4 或更新版本后生效。`, `FlowAcross on "${target?.name}" is too old to receive keys. Update it to 0.2.4 or later.`)}</small>}
    </div>
  );
}
