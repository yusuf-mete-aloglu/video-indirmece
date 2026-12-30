import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import type { MediaInfo } from "./media";
import { cleanContentType, getMediaFilterExtensions, isContentTypeCompatible, kindFromContentType } from "./media";

export interface DownloadProgress {
  readonly receivedBytes: number;
  readonly totalBytes: number | null;
  readonly status: "downloading" | "completed";
}

export interface DownloadOutcome {
  readonly status: "completed" | "cancelled";
}

export type ProgressHandler = (progress: DownloadProgress) => void;

const MAX_BROWSER_DOWNLOAD_BYTES = 200 * 1024 * 1024;

export async function downloadMedia(
  media: MediaInfo,
  signal: AbortSignal,
  onProgress: ProgressHandler,
): Promise<DownloadOutcome> {
  if (isTauri()) return downloadWithDesktop(media, signal, onProgress);
  return downloadInBrowser(media, signal, onProgress);
}

async function downloadWithDesktop(
  media: MediaInfo,
  signal: AbortSignal,
  onProgress: ProgressHandler,
): Promise<DownloadOutcome> {
  if (signal.aborted) return { status: "cancelled" };
  const destination = await save({
    defaultPath: media.fileName,
    filters: [{ name: `${media.kind} dosyası`, extensions: getMediaFilterExtensions(media.kind) }],
  });
  if (!destination || signal.aborted) return { status: "cancelled" };

  const requestId = crypto.randomUUID();
  const channel = new Channel<DownloadProgress>();
  channel.onmessage = onProgress;
  const cancelDownload = (): void => {
    void invoke("cancel_download", { requestId }).catch(() => undefined);
  };
  signal.addEventListener("abort", cancelDownload, { once: true });
  if (signal.aborted) {
    signal.removeEventListener("abort", cancelDownload);
    return { status: "cancelled" };
  }

  try {
    const download = invoke("start_download", {
      requestId,
      url: media.sourceUrl,
      expectedContentType: media.contentType,
      expectedKind: media.kind,
      destination,
      onProgress: channel,
    });
    if (signal.aborted) cancelDownload();
    await download;
    return { status: "completed" };
  } catch (error) {
    if (signal.aborted) return { status: "cancelled" };
    throw new Error("İndirme tamamlanamadı. Bağlantıyı ve kaydetme konumunu kontrol edin.", { cause: error });
  } finally {
    signal.removeEventListener("abort", cancelDownload);
  }
}

async function downloadInBrowser(
  media: MediaInfo,
  signal: AbortSignal,
  onProgress: ProgressHandler,
): Promise<DownloadOutcome> {
  let response: Response;
  try {
    response = await fetch(media.sourceUrl, {
      method: "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal,
    });
  } catch (error) {
    if (signal.aborted) return { status: "cancelled" };
    throw new Error("Tarayıcı bu dosyaya erişemedi (CORS veya kaynak kısıtlaması). Kısıtlamayı aşmıyoruz; izinli seçenek için kaynağın resmi sayfasını açın.", { cause: error });
  }

  if (response.status !== 200) throw new Error("Kaynak tam dosyayı göndermedi. Bağlantı veya erişim izni değişmiş olabilir.");
  if (response.url && new URL(response.url).protocol !== "https:") {
    throw new Error("Dosya güvenli olmayan bir adrese yönlendirildiği için indirme durduruldu.");
  }
  const contentType = cleanContentType(response.headers.get("content-type"));
  const responseKind = kindFromContentType(contentType);
  const hasGenericType = contentType === "" || contentType === "application/octet-stream" || contentType === "binary/octet-stream";
  const expectedIsGeneric = media.contentType === "" || media.contentType === "application/octet-stream" ||
    media.contentType === "binary/octet-stream" || media.contentType === `${media.kind}/*`;
  const typeChanged = responseKind
    ? responseKind !== media.kind || !isContentTypeCompatible(media.fileName, contentType) ||
      (!expectedIsGeneric && contentType !== media.contentType)
    : !hasGenericType || !expectedIsGeneric;
  if (typeChanged) {
    throw new Error("Kaynağın dosya türü kontrol sırasında değişti. Güvenlik için indirme durduruldu.");
  }
  const totalBytes = parseSize(response.headers.get("content-length"));
  if (totalBytes !== null && totalBytes > MAX_BROWSER_DOWNLOAD_BYTES) {
    throw new Error("Bu dosya tarayıcı indirmesi için büyük. Daha büyük dosyalar için masaüstü uygulamasını kullanın.");
  }
  if (!response.body) throw new Error("Tarayıcı indirme akışını başlatamadı. Masaüstü uygulamasını deneyin.");

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel();
        return { status: "cancelled" };
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      receivedBytes += value.byteLength;
      if (receivedBytes > MAX_BROWSER_DOWNLOAD_BYTES) {
        await reader.cancel();
        throw new Error("Bu dosya tarayıcı indirmesi için büyük. Daha büyük dosyalar için masaüstü uygulamasını kullanın.");
      }
      chunks.push(value.buffer instanceof ArrayBuffer ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : value.slice());
      onProgress({ receivedBytes, totalBytes, status: "downloading" });
    }
  } catch (error) {
    if (signal.aborted) return { status: "cancelled" };
    throw new Error("Dosya aktarımı yarıda kesildi. Bağlantınızı kontrol edip yeniden deneyin.", { cause: error });
  } finally {
    reader.releaseLock();
  }

  if (signal.aborted) return { status: "cancelled" };
  if (receivedBytes === 0) throw new Error("Kaynak boş bir dosya gönderdi.");
  const blobType = responseKind ? contentType : hasGenericType ? "" : media.contentType;
  const blob = new Blob(chunks, { type: blobType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = media.fileName;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  onProgress({ receivedBytes, totalBytes, status: "completed" });
  return { status: "completed" };
}

function parseSize(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
