import { invoke, isTauri } from "@tauri-apps/api/core";

export type MediaKind = "video" | "audio" | "image";

export interface MediaInfo {
  readonly title: string;
  readonly fileName: string;
  readonly kind: MediaKind;
  readonly contentType: string;
  readonly sizeBytes: number | null;
  readonly sourceUrl: string;
}

export type InspectionResult =
  | { readonly status: "ready"; readonly media: MediaInfo }
  | { readonly status: "unsupported"; readonly message: string; readonly officialUrl: string };

const MEDIA_EXTENSIONS: Readonly<Record<string, MediaKind>> = {
  mp4: "video", webm: "video", mov: "video", m4v: "video", mkv: "video", avi: "video",
  mp3: "audio", m4a: "audio", aac: "audio", ogg: "audio", oga: "audio", wav: "audio", flac: "audio", opus: "audio",
  jpg: "image", jpeg: "image", png: "image", gif: "image", webp: "image", avif: "image",
};

const EXTENSION_CONTENT_TYPES: Readonly<Record<string, readonly string[]>> = {
  mp4: ["video/mp4"], webm: ["video/webm"], mov: ["video/quicktime", "video/mp4"],
  m4v: ["video/x-m4v", "video/mp4"], mkv: ["video/x-matroska"], avi: ["video/x-msvideo"],
  mp3: ["audio/mpeg"], m4a: ["audio/mp4"], aac: ["audio/aac"], ogg: ["audio/ogg"], oga: ["audio/ogg"],
  wav: ["audio/wav", "audio/x-wav"], flac: ["audio/flac"], opus: ["audio/opus", "audio/ogg"],
  jpg: ["image/jpeg"], jpeg: ["image/jpeg"], png: ["image/png"], gif: ["image/gif"],
  webp: ["image/webp"], avif: ["image/avif"],
};

const PLATFORM_HOSTS = [
  "youtube.com", "youtu.be", "youtube-nocookie.com", "instagram.com", "tiktok.com",
  "googlevideo.com", "ytimg.com", "tiktokcdn.com", "tiktokv.com", "byteoversea.com",
  "cdninstagram.com", "facebook.com", "fb.watch", "fbcdn.net", "vimeo.com", "vimeocdn.com",
  "dailymotion.com", "twitch.tv", "ttvnw.net", "x.com", "twitter.com", "soundcloud.com", "spotify.com",
  "reddit.com", "redd.it", "v.redd.it", "linkedin.com", "pinterest.com", "pin.it", "pinimg.com",
  "snapchat.com", "telegram.org", "t.me", "discord.com", "discordapp.com", "tumblr.com", "bsky.app", "threads.net",
];

export function validateMediaUrl(rawValue: string): URL {
  const value = rawValue.trim();
  if (!value) throw new Error("Kontrol etmek için bir bağlantı yapıştırın.");

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Bağlantı biçimi geçerli değil. Tam bağlantıyı https:// ile birlikte yapıştırın.");
  }

  if (url.protocol !== "https:") {
    throw new Error("Güvenlik için yalnızca HTTPS bağlantıları kabul ediliyor.");
  }
  if (url.username || url.password) {
    throw new Error("Kullanıcı adı veya parola içeren bağlantılar kabul edilmiyor.");
  }
  if (url.port && url.port !== "443") {
    throw new Error("Standart HTTPS bağlantı noktası (443) dışında kalan adresler desteklenmiyor.");
  }
  if (isLocalHost(url.hostname)) {
    throw new Error("Yerel ağ veya bu cihazdaki adresler güvenlik nedeniyle kabul edilmiyor.");
  }

  return url;
}

export async function inspectMedia(rawValue: string): Promise<InspectionResult> {
  const url = validateMediaUrl(rawValue);
  if (isPlatformPage(url.hostname)) {
    return {
      status: "unsupported",
      message: "Bu platformda doğrudan indirme için resmi ve izinli bir yöntem doğrulanamadı. Platformun kendi indirme seçeneğini kullanın.",
      officialUrl: url.href,
    };
  }

  try {
    const media = isTauri()
      ? await invoke<MediaInfo>("inspect_media", { url: url.href })
      : await inspectInBrowser(url);
    return { status: "ready", media };
  } catch (error) {
    const message = getSafeInspectionMessage(error);
    return { status: "unsupported", message, officialUrl: url.href };
  }
}

async function inspectInBrowser(url: URL): Promise<MediaInfo> {
  let response: Response;
  try {
    response = await fetch(url.href, {
      method: "HEAD",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new Error("CORS");
  }

  const finalUrl = validateMediaUrl(response.url || url.href);
  if (isPlatformPage(finalUrl.hostname)) {
    throw new Error("PLATFORM_REDIRECT");
  }
  if (response.status !== 200) {
    throw new Error("NOT_AVAILABLE");
  }

  const contentType = cleanContentType(response.headers.get("content-type"));
  const extension = getUrlExtension(finalUrl);
  const extensionKind = MEDIA_EXTENSIONS[extension] ?? null;
  const contentKind = kindFromContentType(contentType);
  if (extension && (!extensionKind || (contentKind && !EXTENSION_CONTENT_TYPES[extension]?.includes(contentType)))) {
    throw new Error("UNSUPPORTED_TYPE");
  }
  const kind = contentKind ?? (isGenericContentType(contentType) ? extensionKind : null);
  if (!kind) throw new Error("UNSUPPORTED_TYPE");

  const fileName = getFileName(finalUrl);
  return {
    title: fileName,
    fileName,
    kind,
    contentType: contentType || `${kind}/*`,
    sizeBytes: parseSize(response.headers.get("content-length")),
    sourceUrl: url.href,
  };
}

function getSafeInspectionMessage(error: unknown): string {
  const safeNativeMessages = new Set([
    "Yalnızca standart HTTPS adresleri kabul ediliyor.",
    "Yerel ağ veya bu cihazdaki adresler güvenlik nedeniyle kabul edilmiyor.",
    "Yerel veya özel ağ adreslerine erişim engellendi.",
    "Bağlantıda bir sunucu adı bulunamadı.",
    "Sunucu adresi çözümlenemedi. Bağlantıyı kontrol edin.",
    "Sunucu yerel veya özel bir ağa yöneldiği için istek durduruldu.",
    "Güvenli bağlantı başlatılamadı.",
    "Dosya erişilebilir değil veya kaynak kontrol isteğini kabul etmedi.",
    "Bu bağlantı doğrudan desteklenen bir medya dosyası değil.",
    "Bu platformda doğrudan indirme desteklenmiyor.",
    "Kaynağa güvenli bağlantı kurulamadı. Adresi ve internet bağlantınızı kontrol edin.",
    "Kaynağın yönlendirme adresi geçerli değil.",
    "Kaynak çok fazla yönlendirme yaptı; istek durduruldu.",
  ]);
  if (typeof error === "string") return safeNativeMessages.has(error) ? error : "Bağlantı kontrol edilemedi. HTTPS adresini ve internet bağlantınızı kontrol edin.";
  if (error instanceof Error) {
    if (error.message.startsWith("Kontrol etmek") || error.message.startsWith("Bağlantı biçimi") ||
      error.message.startsWith("Güvenlik") || error.message.startsWith("Kullanıcı adı") ||
      error.message.startsWith("Standart HTTPS") || error.message.startsWith("Yerel ağ")) {
      return error.message;
    }
    switch (error.message) {
      case "CORS":
        return "Tarayıcı bu adresten dosya bilgisi almaya izin vermedi (CORS). Kısıtlamayı aşmıyoruz; izinli bir indirme seçeneği için kaynağın kendi sayfasını açın.";
      case "PLATFORM_REDIRECT":
        return "Bağlantı bir platform sayfasına yönlendirildi. Bu kaynakta doğrudan indirme desteklenmiyor.";
      case "NOT_AVAILABLE":
        return "Dosya erişilebilir değil veya kaynak bu tür bir kontrolü desteklemiyor. Bağlantıyı ve erişim iznini kontrol edin.";
      default:
        return safeNativeMessages.has(error.message)
          ? error.message
          : "Bu bağlantı desteklenen doğrudan bir medya dosyası değil. Yalnızca indirme izni olan dosyaları kullanın.";
    }
  }
  return "Bağlantı kontrol edilemedi. HTTPS adresini ve internet bağlantınızı kontrol edin.";
}

export function kindLabel(kind: MediaKind): string {
  const labels: Readonly<Record<MediaKind, string>> = { video: "Video", audio: "Ses", image: "Görsel" };
  return labels[kind];
}

export function formatFileSize(sizeBytes: number | null): string {
  if (sizeBytes === null || !Number.isFinite(sizeBytes) || sizeBytes < 0) return "Kaynak bildirmiyor";
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = sizeBytes / 1024;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 }).format(size)} ${units[unitIndex]}`;
}

export function getExtension(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  return MEDIA_EXTENSIONS[extension] ? extension : "";
}

export function isContentTypeCompatible(fileName: string, contentType: string): boolean {
  const extension = getExtension(fileName);
  return !extension || (EXTENSION_CONTENT_TYPES[extension]?.includes(contentType) ?? false);
}

export function getMediaFilterExtensions(kind: MediaKind): string[] {
  return Object.entries(MEDIA_EXTENSIONS)
    .filter(([, mediaKind]) => mediaKind === kind)
    .map(([extension]) => extension);
}

export function kindFromContentType(contentType: string): MediaKind | null {
  if (["video/mp4", "video/webm", "video/quicktime", "video/x-matroska", "video/x-msvideo", "video/x-m4v"].includes(contentType)) return "video";
  if (["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/x-wav", "audio/flac", "audio/opus"].includes(contentType)) return "audio";
  if (["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"].includes(contentType)) return "image";
  return null;
}

function isGenericContentType(contentType: string): boolean {
  return contentType === "" || contentType === "application/octet-stream" || contentType === "binary/octet-stream";
}

export function cleanContentType(value: string | null): string {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

function getUrlExtension(url: URL): string {
  const fileName = url.pathname.split("/").pop() ?? "";
  const separator = fileName.lastIndexOf(".");
  if (separator <= 0 || separator === fileName.length - 1) return "";
  return fileName.slice(separator + 1).toLowerCase();
}

function isPlatformPage(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return PLATFORM_HOSTS.some((platformHost) => host === platformHost || host.endsWith(`.${platformHost}`));
}

function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host.startsWith("[")) {
    const ipv6 = host.slice(1, -1);
    if (ipv6 === "::" || ipv6 === "::1" || /^f[cd]/.test(ipv6) || /^fe[89ab]/.test(ipv6) ||
      /^fec[0-9a-f]/.test(ipv6) || /^2001:db8(?::|$)/.test(ipv6) || /^2002:/.test(ipv6) || /^64:ff9b:/.test(ipv6)) return true;
    const segments = parseIpv6Segments(ipv6);
    if (!segments) return true;
    const isIpv4Mapped = segments.slice(0, 5).every((segment) => segment === 0) && segments[5] === 0xffff;
    const isIpv4Compatible = segments.slice(0, 6).every((segment) => segment === 0);
    if (!isIpv4Mapped && !isIpv4Compatible) return false;
    if (isIpv4Compatible && !isIpv4Mapped) return true;
    const [high = 0, low = 0] = segments.slice(6);
    return isLocalHost(`${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`);
  }

  const segments = host.split(".").map(Number);
  if (segments.length !== 4 || segments.some((segment) => !Number.isInteger(segment) || segment < 0 || segment > 255)) return false;
  const [first = 0, second = 0, third = 0] = segments;
  return first === 0 || first === 10 || first === 127 ||
    (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 192 && (second === 168 || (second === 0 && (third === 0 || third === 2)) || (second === 88 && third === 99))) ||
    (first === 198 && (second === 18 || second === 19 || second === 51)) ||
    (first === 203 && second === 0 && third === 113) || first >= 224;
}

function parseIpv6Segments(address: string): number[] | null {
  let value = address;
  const dottedTail = value.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (dottedTail) {
    const octets = dottedTail.split(".").map(Number);
    if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
    const high = ((octets[0] ?? 0) << 8) | (octets[1] ?? 0);
    const low = ((octets[2] ?? 0) << 8) | (octets[3] ?? 0);
    value = `${value.slice(0, value.length - dottedTail.length)}${high.toString(16)}:${low.toString(16)}`;
  }

  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missingCount = 8 - left.length - right.length;
  if ((halves.length === 1 && missingCount !== 0) || (halves.length === 2 && missingCount < 1)) return null;
  const values = [...left, ...Array.from({ length: missingCount }, () => "0"), ...right];
  if (values.some((part) => !/^[0-9a-f]{1,4}$/i.test(part))) return null;
  return values.map((part) => Number.parseInt(part, 16));
}

function getFileName(url: URL): string {
  const finalSegment = url.pathname.split("/").pop() ?? "";
  let fileName = finalSegment;
  try {
    fileName = decodeURIComponent(finalSegment);
  } catch {
    fileName = finalSegment;
  }
  const safeName = fileName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim();
  return safeName || "medya-dosyasi";
}

function parseSize(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
