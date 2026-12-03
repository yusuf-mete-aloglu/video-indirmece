import { useRef, useState, type FormEvent } from "react";
import { downloadMedia, type DownloadProgress } from "./lib/download";
import {
  formatFileSize,
  inspectMedia,
  kindLabel,
  type InspectionResult,
  type MediaInfo,
} from "./lib/media";
import { isTauri } from "@tauri-apps/api/core";

type ViewState = "idle" | "checking" | "ready" | "unsupported" | "downloading" | "complete" | "error";

const releasesUrl = import.meta.env.VITE_RELEASES_URL?.trim() || null;

function App() {
  const [url, setUrl] = useState("");
  const [state, setState] = useState<ViewState>("idle");
  const [result, setResult] = useState<InspectionResult | null>(null);
  const [media, setMedia] = useState<MediaInfo | null>(null);
  const [message, setMessage] = useState("");
  const [hasPermission, setHasPermission] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const desktop = isTauri();

  async function handleCheck(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    controllerRef.current?.abort();
    setState("checking");
    setMessage("");
    setMedia(null);
    setResult(null);
    setProgress(null);
    setHasPermission(false);

    try {
      const inspection = await inspectMedia(url);
      setResult(inspection);
      if (inspection.status === "ready") {
        setMedia(inspection.media);
        setState("ready");
      } else {
        setMessage(inspection.message);
        setState("unsupported");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Bağlantı kontrol edilemedi.");
      setState("error");
    }
  }

  async function handleDownload(): Promise<void> {
    if (!media) return;
    if (!hasPermission) {
      setMessage("Devam etmek için içeriği indirme hakkınız olduğunu onaylayın.");
      setState("error");
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setState("downloading");
    setMessage("");
    setProgress({ receivedBytes: 0, totalBytes: media.sizeBytes, status: "downloading" });

    try {
      const outcome = await downloadMedia(media, controller.signal, setProgress);
      if (outcome.status === "cancelled") {
        setMessage("İndirme iptal edildi.");
        setState("ready");
        return;
      }
      setState("complete");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "İndirme tamamlanamadı.");
      setState("error");
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  function handleCancel(): void {
    controllerRef.current?.abort();
  }

  function handleUrlChange(value: string): void {
    setUrl(value);
    setState("idle");
    setMessage("");
    setMedia(null);
    setResult(null);
    setProgress(null);
    setHasPermission(false);
  }

  function handlePermissionChange(checked: boolean): void {
    setHasPermission(checked);
    if (state === "error") {
      setMessage("");
      setState("ready");
    }
  }

  const percent = progress?.totalBytes
    ? Math.min(100, Math.round((progress.receivedBytes / progress.totalBytes) * 100))
    : null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Video İndirmece ana sayfa">
          <span className="brand-mark" aria-hidden="true"><LinkIcon /></span>
          <span className="brand-name">video<span>indirmece</span></span>
        </a>
        <nav className="top-nav" aria-label="Ana menü">
          <a href="#nasil-calisir">Nasıl çalışır?</a>
          <a href="#hakkinda">Hakkında</a>
          {!desktop && (
            <a className="nav-download" href="#masaustu">
              <DownloadIcon /> Masaüstü uygulaması
            </a>
          )}
          {desktop && <span className="desktop-badge"><span /> Masaüstü uygulaması</span>}
        </nav>
      </header>

      <main id="top">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot" /> SADECE İZİNLİ İÇERİKLER</div>
            <h1 id="hero-title">Bağlantını kontrol et.<br /><span>Kararını sen ver.</span></h1>
            <p className="hero-intro">
              İndirme izni olan doğrudan medya dosyalarını kontrol et. Platform kısıtlamalarını aşmadan, neyin desteklendiğini açıkça gör.
            </p>
            <div className="trust-points" aria-label="Gizlilik ve güvenlik özellikleri">
              <span><CheckIcon /> Hesap bilgisi istemez</span>
              <span><CheckIcon /> Bağlantıları kaydetmez</span>
            </div>
          </div>

          <section className="check-card" aria-labelledby="check-title">
            <div className="card-heading">
              <div>
                <p className="card-overline">HIZLI KONTROL</p>
                <h2 id="check-title">Medya bağlantısı</h2>
              </div>
              <span className="secure-mark" aria-label="HTTPS güvenli bağlantı"><LockIcon /></span>
            </div>

            <form onSubmit={handleCheck} noValidate>
              <label htmlFor="media-url">Dosyanın doğrudan HTTPS bağlantısı</label>
              <div className="url-field">
                <LinkIcon />
                <input
                  id="media-url"
                  name="media-url"
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  placeholder="https://ornek.com/video.mp4"
                  value={url}
                  onChange={(event) => handleUrlChange(event.target.value)}
                  aria-describedby="url-hint"
                  disabled={state === "checking" || state === "downloading"}
                  required
                />
              </div>
              <p className="field-hint" id="url-hint">Yalnızca doğrudan dosya adresleri. Platform sayfaları desteklenmez.</p>
              <button className="primary-button" type="submit" disabled={state === "checking" || state === "downloading"}>
                {state === "checking" ? <Spinner /> : <ScanIcon />}
                {state === "checking" ? "Bağlantı kontrol ediliyor" : "Bağlantıyı kontrol et"}
                {state !== "checking" && <ArrowIcon />}
              </button>
            </form>

            {!desktop && <DesktopDownloadLinks />}

            {(state === "ready" || state === "downloading" || state === "complete" || state === "error") && media && (
              <MediaPanel
                media={media}
                state={state}
                progress={progress}
                percent={percent}
                hasPermission={hasPermission}
                onPermissionChange={handlePermissionChange}
                onDownload={() => void handleDownload()}
                onCancel={handleCancel}
                message={message}
              />
            )}

            {(state === "unsupported" || (state === "error" && !media)) && message && (
              <div className={`feedback feedback-${state}`} role="status" aria-live="polite">
                <span className="feedback-icon"><InfoIcon /></span>
                <div>
                  <strong>{state === "unsupported" ? "Bu bağlantı desteklenmiyor" : "İşlem tamamlanamadı"}</strong>
                  <p>{message}</p>
                  {result?.status === "unsupported" && (
                    <a className="official-link" href={result.officialUrl} target="_blank" rel="noopener noreferrer">
                      Kaynağın sayfasını aç <ExternalIcon />
                    </a>
                  )}
                  {media && message.includes("CORS") && (
                    <a className="official-link" href={media.sourceUrl} target="_blank" rel="noopener noreferrer">
                      Kaynağın sayfasını aç <ExternalIcon />
                    </a>
                  )}
                </div>
              </div>
            )}

            {state === "complete" && (
              <div className="feedback feedback-success" role="status" aria-live="polite">
                <span className="feedback-icon"><CheckIcon /></span>
                <div><strong>İndirme tamamlandı</strong><p>Dosya seçtiğiniz konuma kaydedildi.</p></div>
              </div>
            )}
          </section>
        </section>

        <section className="steps-section" id="nasil-calisir" aria-labelledby="steps-title">
          <div className="section-heading">
            <p className="card-overline">AÇIK VE BASİT</p>
            <h2 id="steps-title">Nasıl çalışır?</h2>
          </div>
          <div className="steps-grid">
            <Step number="01" title="Bağlantıyı yapıştır" text="Sahibi olduğunuz veya indirme izniniz bulunan dosyanın HTTPS adresini ekleyin." />
            <Step number="02" title="Desteği kontrol et" text="Dosya türü ve erişilebilir bilgileri kontrol edilir. Desteklenmeyen kaynaklar açıkça belirtilir." />
            <Step number="03" title="Konumu seç ve indir" text="Masaüstü uygulamasında kaydetme yerini siz seçersiniz. İstediğiniz an iptal edebilirsiniz." />
          </div>
        </section>

        <section className="policy-note" aria-label="Kullanım sınırları">
          <span className="policy-icon"><ShieldIcon /></span>
          <div>
            <strong>İzinli indirme, açık sınırlar</strong>
            <p>YouTube, Instagram ve benzeri platformlardan indirme denenmez. DRM, hesap girişi, özel erişim veya platform korumaları aşılmaz.</p>
          </div>
        </section>

        <section className="about-section" id="hakkinda" aria-labelledby="about-title">
          <div>
            <p className="card-overline">PROJE HAKKINDA</p>
            <h2 id="about-title">Açık, doğrudan ve izinli.</h2>
            <p>Video İndirmece yalnızca doğrudan medya bağlantılarını kontrol eder. Web sürümünü GitHub Pages üzerinden açabilirsin.</p>
          </div>
          <a className="about-link" href="https://leonimos11.github.io/video-indirmece/" target="_blank" rel="noopener noreferrer">
            GitHub.io sitesini aç <ExternalIcon />
          </a>
        </section>
      </main>

      <footer className="footer">
        <a className="brand footer-brand" href="#top"><span className="brand-mark" aria-hidden="true"><LinkIcon /></span><span className="brand-name">video<span>indirmece</span></span></a>
        <p>Bağlantılar cihazında kontrol edilir; uygulama sunucu üzerinden indirme yapmaz.</p>
        <span className="footer-version">v0.1 · Türkçe</span>
      </footer>
    </div>
  );
}

interface MediaPanelProps {
  readonly media: MediaInfo;
  readonly state: ViewState;
  readonly progress: DownloadProgress | null;
  readonly percent: number | null;
  readonly hasPermission: boolean;
  readonly onPermissionChange: (checked: boolean) => void;
  readonly onDownload: () => void;
  readonly onCancel: () => void;
  readonly message: string;
}

function MediaPanel({ media, state, progress, percent, hasPermission, onPermissionChange, onDownload, onCancel, message }: MediaPanelProps) {
  return (
    <div className="media-panel" aria-live="polite">
      <div className="media-panel-heading"><span className="result-check"><CheckIcon /></span><strong>Doğrudan medya dosyası bulundu</strong></div>
      <div className="media-file">
        <span className={`file-type file-type-${media.kind}`} aria-hidden="true"><MediaIcon kind={media.kind} /></span>
        <div className="file-text"><strong title={media.title}>{media.title}</strong><span>{kindLabel(media.kind)} · {media.contentType}</span></div>
        <span className="file-size">{formatFileSize(media.sizeBytes)}</span>
      </div>
      <div className="quality-note"><span className="sparkle">✦</span><span>Kalite: <strong>Kaynağın sunduğu özgün dosya</strong></span></div>

      {state === "downloading" ? (
        <div className="download-progress">
          <div className="progress-heading"><span>İndirme sürüyor</span><span>{percent === null ? formatFileSize(progress?.receivedBytes ?? 0) : `${percent}%`}</span></div>
          <div className={`progress-track${percent === null ? " progress-indeterminate" : ""}`} role="progressbar" aria-label="İndirme ilerlemesi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
            {percent !== null && <span style={{ width: `${percent}%` }} />}
          </div>
          <div className="progress-footer"><span>{formatFileSize(progress?.receivedBytes ?? 0)} / {formatFileSize(progress?.totalBytes ?? null)}</span><button className="cancel-button" type="button" onClick={onCancel}>İptal et</button></div>
        </div>
      ) : state === "complete" ? null : (
        <>
          <label className="permission-check">
            <input type="checkbox" checked={hasPermission} onChange={(event) => onPermissionChange(event.target.checked)} />
            <span className="custom-check"><CheckIcon /></span>
            <span>Bu içeriği indirme hakkım olduğunu onaylıyorum.</span>
          </label>
          <button className="download-button" type="button" onClick={onDownload}>
            <DownloadIcon /> İndirmeyi başlat <ArrowIcon />
          </button>
          {message && <p className="inline-error" role="alert">{message}</p>}
          {state === "error" && message.toLowerCase().includes("cors") && (
            <a className="official-link" href={media.sourceUrl} target="_blank" rel="noopener noreferrer">
              Kaynağın sayfasını aç <ExternalIcon />
            </a>
          )}
        </>
      )}
    </div>
  );
}

function DesktopDownloadLinks() {
  const releaseLinks = [
    { label: "Windows", platform: "Windows", icon: <WindowsIcon /> },
    { label: "macOS", platform: "macOS", icon: <AppleIcon /> },
  ];
  return (
    <div className="hero-download-links" id="masaustu" aria-labelledby="desktop-title">
      <div className="hero-download-heading"><strong id="desktop-title">Masaüstü uygulamasını indir</strong><span>Windows · macOS</span></div>
      <div className="hero-download-options">
        {releaseLinks.map((link) => releasesUrl ? (
          <a className="platform-button" href={releasesUrl} key={link.platform} target="_blank" rel="noopener noreferrer" aria-label={`${link.platform} kurulumu için GitHub Releases sayfasını aç`}>
            {link.icon}<span>{link.label}</span><ExternalIcon />
          </a>
        ) : (
          <span className="platform-button platform-unavailable" key={link.platform} aria-disabled="true" title="GitHub Releases adresi yayımlama derlemesinde eklenir">
            {link.icon}<span>{link.label}</span><LockIcon />
          </span>
        ))}
      </div>
      {!releasesUrl && <p className="release-hint">Sürümler, GitHub Pages derlemesinde depo adresi eklendiğinde etkinleşir.</p>}
    </div>
  );
}

function Step({ number, title, text }: { readonly number: string; readonly title: string; readonly text: string }) {
  return <article className="step-card"><span className="step-number">{number}</span><h3>{title}</h3><p>{text}</p></article>;
}

function MediaIcon({ kind }: { readonly kind: MediaInfo["kind"] }) {
  if (kind === "video") return <VideoIcon />;
  if (kind === "audio") return <AudioIcon />;
  return <ImageIcon />;
}

function LinkIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10.5 13.5a4.95 4.95 0 0 0 7.01 0l2.12-2.12a4.95 4.95 0 0 0-7-7L11.4 5.6M13.5 10.5a4.95 4.95 0 0 0-7.01 0l-2.12 2.12a4.95 4.95 0 0 0 7 7l1.23-1.23" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function CheckIcon() { return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m4.5 10.4 3.6 3.5 7.5-7.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function ArrowIcon() { return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 10h12m-5-5 5 5-5 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function DownloadIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.5v11m0 0 4-4m-4 4-4-4M4.5 16v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function LockIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="5" y="10" width="14" height="10.5" rx="2" stroke="currentColor" strokeWidth="1.6" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>; }
function ScanIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 3.5H5.5a2 2 0 0 0-2 2V8m12-4.5h3a2 2 0 0 1 2 2V8M3.5 16v2.5a2 2 0 0 0 2 2H8m12.5-4.5v2.5a2 2 0 0 1-2 2H16M7 12h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>; }
function InfoIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.7" /><path d="M12 11v5m0-8h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>; }
function ExternalIcon() { return <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M11.5 4H16v4.5M16 4l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /><path d="M14 10v4.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 4 14.5v-7A1.5 1.5 0 0 1 5.5 6H10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function ShieldIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.5 19 6v5.2c0 4.5-2.9 7.7-7 9.3-4.1-1.6-7-4.8-7-9.3V6l7-2.5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function VideoIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="5.5" width="12" height="13" rx="2" stroke="currentColor" strokeWidth="1.6" /><path d="m15.5 10 5-3v10l-5-3" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>; }
function AudioIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 10v4m4-7v10m4-13v16m4-13v10m4-7v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>; }
function ImageIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.5" y="4" width="17" height="16" rx="2" stroke="currentColor" strokeWidth="1.6" /><circle cx="9" cy="9.5" r="1.5" stroke="currentColor" strokeWidth="1.5" /><path d="m5 17 5-4 3 2 3-4 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>; }
function WindowsIcon() { return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 5.1 10.8 4v7.5H3V5.1Zm8.9-1.3L21 2.5v9h-9.1V3.8ZM3 12.8h7.8v7.5L3 19.2v-6.4Zm8.9 0H21v9l-9.1-1.3v-7.7Z" /></svg>; }
function AppleIcon() { return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.6 12.8c0-2.2 1.8-3.3 1.9-3.4a4.2 4.2 0 0 0-3.3-1.8c-1.4-.1-2.7.8-3.4.8-.7 0-1.8-.8-3-.7a4.5 4.5 0 0 0-3.8 2.3c-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.7 2.3 2.9 2.2 1.1 0 1.5-.7 2.9-.7s1.8.7 3 .7c1.2 0 2-1.1 2.8-2.2.9-1.3 1.3-2.5 1.3-2.6-.1 0-2.5-1-2.5-3.9ZM15.4 6.2a4.1 4.1 0 0 0 1-3 4.2 4.2 0 0 0-2.7 1.4 3.8 3.8 0 0 0-1 2.9 3.5 3.5 0 0 0 2.7-1.3Z" /></svg>; }
function Spinner() { return <span className="spinner" aria-hidden="true" />; }

export default App;
