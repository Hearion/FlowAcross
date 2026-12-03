// 「文件传输」页：等待手动接收的文件、正在进行和最近结束的跨设备复制，以及剪贴板和限速的设置。

import { api } from "./api";
import { t } from "./i18n";
import { ClipboardSetting, TransferLimitSetting } from "./SettingsControls";
import type { FileOfferView, Settings, StateView, TransferView } from "./types";
import { Appear, CloseIcon, FolderIcon, Tip, TransferIcon, isMac } from "./ui";
import { ProgressBar } from "./Updater";

/** 与 flow-core 的 files::AUTO_FETCH_LIMIT 一致：超过它的文件不自动接收。 */
const AUTO_FETCH_LIMIT = 1024 * 1024 * 1024;

/** 1.2 KB / 34.5 MB / 3.2 GB。 */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let i = -1;
  do {
    v /= 1000;
    i++;
  } while (v >= 1000 && i < units.length - 1);
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** `folder`：接收目录的文件夹名（英文界面里用来说文件存在哪）。 */
function statusText(x: TransferView, folder: string | null): string {
  const progress = `${formatBytes(x.done)} / ${formatBytes(x.total)}`;
  switch (x.status) {
    case "running":
      return x.incoming ? t(`正在从${x.peer_name}接收，${progress}`, `Receiving from ${x.peer_name}, ${progress}`) : t(`正在发给${x.peer_name}，${progress}`, `Sending to ${x.peer_name}, ${progress}`);
    case "done":
      if (!x.incoming) return t(`已发给${x.peer_name}`, `Sent to ${x.peer_name}`);
      return x.pasteable
        ? t(`来自${x.peer_name}，${formatBytes(x.total)}`, `From ${x.peer_name}, ${formatBytes(x.total)}`)
        : t("已收到，保存在下载文件夹的「流界」里", folder ? `Received. Saved in "${folder}" in your Downloads folder` : "Received. Saved in your Downloads folder");
    case "canceled":
      return t("已取消", "Canceled");
    case "failed":
      return x.error ?? t("传输失败", "Transfer failed");
  }
}

function OfferCard({ offer }: { offer: FileOfferView }) {
  return (
    <Appear motion="down" className="fa-transfer-offer">
      <div>
        <span className="fa-transfer-offer-icon">
          <TransferIcon incoming />
        </span>
        <span>
          <strong>
            {t(`${offer.peer_name}复制了「${offer.label}」`, `${offer.peer_name} copied "${offer.label}"`)}
          </strong>
          <small>
            {t(`共 ${offer.files} 个文件，${formatBytes(offer.bytes)}。`, `${offer.files} file${offer.files === 1 ? "" : "s"}, ${formatBytes(offer.bytes)}. `)}
            {offer.bytes > AUTO_FETCH_LIMIT ? t("超过 1 GB，需要手动接收。", "Over 1 GB, so you need to accept it manually.") : t("还没有接收。", "Not received yet.")}
          </small>
        </span>
      </div>
      <button className="fa-button primary" onClick={() => api.acceptFiles()}>
        {t("立即接收", "Accept now")}
      </button>
    </Appear>
  );
}

function TransferRow({ t: x, folder }: { t: TransferView; folder: string | null }) {
  const running = x.status === "running";
  const pct = x.total > 0 ? Math.min(1, x.done / x.total) : 1;
  return (
    <Appear motion="row" className={`fa-transfer-row ${x.status}`}>
      <span className="fa-transfer-icon">
        <TransferIcon incoming={x.incoming} />
      </span>
      <div className="fa-transfer-info">
        <div className="fa-transfer-name">
          <Tip text={x.label}><span>{x.label}</span></Tip>
          {x.status === "done" && x.pasteable && (
            <Appear as="span" motion="pop" className="fa-badge ok fa-transfer-complete">
              {t(`可直接 ${isMac ? "⌘V" : "Ctrl+V"} 粘贴`, `Ready to paste with ${isMac ? "⌘V" : "Ctrl+V"}`)}
            </Appear>
          )}
        </div>
        <div className={`fa-transfer-sub ${x.status === "failed" ? "fa-danger-text" : ""}`}>{statusText(x, folder)}</div>
        {running && <ProgressBar value={pct} label={t(`「${x.label}」的传输进度`, `Transfer progress for "${x.label}"`)} />}
      </div>
      {running ? (
        <button className="fa-button small" onClick={() => api.cancelTransfer(x.id)}>
          {t("取消", "Cancel")}
        </button>
      ) : (
        <Tip text={t("从列表中移除", "Remove from list")}><button className="fa-icon-button" aria-label={t(`从列表中移除「${x.label}」`, `Remove "${x.label}" from list`)} onClick={() => api.dismissTransfer(x.id)}>
          <CloseIcon />
        </button></Tip>
      )}
    </Appear>
  );
}

export function TransfersPage({ state, update, onError }: { state: StateView; update: (patch: Partial<Settings>) => void; onError: (msg: string) => void }) {
  const s = state.settings;
  const folder = state.receive_dir?.split(/[\\/]/).filter(Boolean).pop() ?? null;
  return (
    <main className="fa-secondary-page fa-scroll">
      <div className="fa-secondary-content">
        <header className="fa-secondary-heading">
          <div>
            <h1 className="fa-secondary-title">{t("传输记录", "Transfers")}</h1>
            <p className="fa-secondary-lead">
              {state.receive_dir ? (
                <>
                  {t("局域网加密直传。接收目录", "Encrypted and direct over your local network. Files are saved to")} <code className="fa-selectable">{state.receive_dir}</code>
                </>
              ) : (
                t("找不到本机的下载文件夹，暂时无法接收文件。", "Couldn't find this computer's Downloads folder, so files can't be received for now.")
              )}
            </p>
          </div>
          {state.receive_dir && (
            <button className="fa-button" onClick={() => api.openReceivedFiles().catch((e) => onError(String(e)))}>
              <FolderIcon /> {t("打开文件夹", "Open folder")}
            </button>
          )}
        </header>

        {state.file_offer && <OfferCard offer={state.file_offer} />}

        <section className="fa-panel">
          <div className="fa-panel-header">
            <h2 className="fa-panel-title">
              {t("最近传输", "Recent transfers")} <span className="fa-secondary-count">{state.transfers.length}</span>
            </h2>
          </div>
          {state.transfers.length === 0 ? (
            <p className="fa-empty-state">{t("暂无传输记录。收到或发送文件后会显示在这里。", "No transfers yet. Files you send or receive will show up here.")}</p>
          ) : (
            state.transfers.map((x) => <TransferRow key={x.id} t={x} folder={folder} />)
          )}
        </section>

        <section className="fa-panel">
          <ClipboardSetting settings={s} update={update} />
          {s.clipboard && s.clipboard_files && <TransferLimitSetting settings={s} update={update} />}
        </section>

        <p className="fa-note">
          {t(
            "在一台电脑上复制文件后，把键鼠切到另一台，文件会自动传过去并放进它的剪贴板，在 Finder 或资源管理器里粘贴即可。" +
              "传完之前粘贴的还是原来的内容。两边都需要流界 0.1.5 或更新版本。" +
              "截图和复制的图片也一样，传过去后直接粘贴就是图片（两边都需要 0.2.0 或更新版本，否则粘贴出来是一个图片文件）。" +
              "内容通过加密连接直接在电脑之间传输，不经过任何服务器。",
            "Copy files on one computer, then switch the keyboard and mouse to another: the files are sent over automatically and placed on its clipboard, ready to paste in Finder or File Explorer. " +
              "Until the transfer finishes, pasting gives you the previous clipboard content. Both sides need FlowAcross 0.1.5 or later. " +
              "Screenshots and copied images work the same way and paste as images (both sides need 0.2.0 or later; otherwise they paste as an image file). " +
              "Everything travels directly between your computers over an encrypted connection and never passes through a server.",
          )}
        </p>
      </div>
    </main>
  );
}
