// 「文件传输」页：等待手动接收的文件、正在进行和最近结束的跨设备复制，以及剪贴板和限速的设置。

import { api } from "./api";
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

function statusText(t: TransferView): string {
  const progress = `${formatBytes(t.done)} / ${formatBytes(t.total)}`;
  switch (t.status) {
    case "running":
      return t.incoming ? `正在从${t.peer_name}接收，${progress}` : `正在发给${t.peer_name}，${progress}`;
    case "done":
      if (!t.incoming) return `已发给${t.peer_name}`;
      return t.pasteable ? `来自${t.peer_name}，${formatBytes(t.total)}` : "已收到，保存在下载文件夹的「流界」里";
    case "canceled":
      return "已取消";
    case "failed":
      return t.error ?? "传输失败";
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
            {offer.peer_name}复制了「{offer.label}」
          </strong>
          <small>
            共 {offer.files} 个文件，{formatBytes(offer.bytes)}。
            {offer.bytes > AUTO_FETCH_LIMIT ? "超过 1 GB，需要手动接收。" : "还没有接收。"}
          </small>
        </span>
      </div>
      <button className="fa-button primary" onClick={() => api.acceptFiles()}>
        立即接收
      </button>
    </Appear>
  );
}

function TransferRow({ t }: { t: TransferView }) {
  const running = t.status === "running";
  const pct = t.total > 0 ? Math.min(1, t.done / t.total) : 1;
  return (
    <Appear motion="row" className={`fa-transfer-row ${t.status}`}>
      <span className="fa-transfer-icon">
        <TransferIcon incoming={t.incoming} />
      </span>
      <div className="fa-transfer-info">
        <div className="fa-transfer-name">
          <Tip text={t.label}><span>{t.label}</span></Tip>
          {t.status === "done" && t.pasteable && (
            <Appear as="span" motion="pop" className="fa-badge ok fa-transfer-complete">
              可直接 {isMac ? "⌘V" : "Ctrl+V"} 粘贴
            </Appear>
          )}
        </div>
        <div className={`fa-transfer-sub ${t.status === "failed" ? "fa-danger-text" : ""}`}>{statusText(t)}</div>
        {running && <ProgressBar value={pct} label={`「${t.label}」的传输进度`} />}
      </div>
      {running ? (
        <button className="fa-button small" onClick={() => api.cancelTransfer(t.id)}>
          取消
        </button>
      ) : (
        <Tip text="从列表中移除"><button className="fa-icon-button" aria-label={`从列表中移除「${t.label}」`} onClick={() => api.dismissTransfer(t.id)}>
          <CloseIcon />
        </button></Tip>
      )}
    </Appear>
  );
}

export function TransfersPage({ state, update, onError }: { state: StateView; update: (patch: Partial<Settings>) => void; onError: (msg: string) => void }) {
  const s = state.settings;
  return (
    <main className="fa-secondary-page fa-scroll">
      <div className="fa-secondary-content">
        <header className="fa-secondary-heading">
          <div>
            <h1 className="fa-secondary-title">传输记录</h1>
            <p className="fa-secondary-lead">
              {state.receive_dir ? (
                <>
                  局域网加密直传。接收目录 <code className="fa-selectable">{state.receive_dir}</code>
                </>
              ) : (
                "找不到本机的下载文件夹，暂时无法接收文件。"
              )}
            </p>
          </div>
          {state.receive_dir && (
            <button className="fa-button" onClick={() => api.openReceivedFiles().catch((e) => onError(String(e)))}>
              <FolderIcon /> 打开文件夹
            </button>
          )}
        </header>

        {state.file_offer && <OfferCard offer={state.file_offer} />}

        <section className="fa-panel">
          <div className="fa-panel-header">
            <h2 className="fa-panel-title">
              最近传输 <span className="fa-secondary-count">{state.transfers.length}</span>
            </h2>
          </div>
          {state.transfers.length === 0 ? (
            <p className="fa-empty-state">暂无传输记录。收到或发送文件后会显示在这里。</p>
          ) : (
            state.transfers.map((t) => <TransferRow key={t.id} t={t} />)
          )}
        </section>

        <section className="fa-panel">
          <ClipboardSetting settings={s} update={update} />
          {s.clipboard && s.clipboard_files && <TransferLimitSetting settings={s} update={update} />}
        </section>

        <p className="fa-note">
          {"在一台电脑上复制文件后，把键鼠切到另一台，文件会自动传过去并放进它的剪贴板，在 Finder 或资源管理器里粘贴即可。" +
            "传完之前粘贴的还是原来的内容。两边都需要流界 0.1.5 或更新版本。" +
            "截图和复制的图片也一样，传过去后直接粘贴就是图片（两边都需要 0.2.0 或更新版本，否则粘贴出来是一个图片文件）。" +
            "内容通过加密连接直接在电脑之间传输，不经过任何服务器。"}
        </p>
      </div>
    </main>
  );
}
