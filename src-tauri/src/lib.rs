use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use reqwest::{header, redirect::Policy, Client, Method, Response, StatusCode};
use serde::Serialize;
use tauri::{ipc::Channel, State};
use tokio::io::AsyncWriteExt;
use url::Url;

const MAX_REDIRECTS: usize = 5;
const MAX_ACTIVE_DOWNLOADS: usize = 3;

#[derive(Default)]
struct DownloadTasks(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MediaInfo {
    title: String,
    file_name: String,
    kind: String,
    content_type: String,
    size_bytes: Option<u64>,
    source_url: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    received_bytes: u64,
    total_bytes: Option<u64>,
    status: String,
}

#[tauri::command]
async fn inspect_media(url: String) -> Result<MediaInfo, String> {
    let parsed_url = validate_public_https_url(&url).await?.0;
    let mut response = request_with_redirects(parsed_url, Method::HEAD, false, Some(Duration::from_secs(20)), None).await?;
    let mut used_range_fallback = false;

    if response.status() == StatusCode::METHOD_NOT_ALLOWED || response.status() == StatusCode::NOT_IMPLEMENTED {
        let fallback_url = response.url().clone();
        drop(response);
        response = request_with_redirects(fallback_url, Method::GET, true, Some(Duration::from_secs(20)), None).await?;
        used_range_fallback = true;
    }
    if !response.status().is_success() && response.status() != StatusCode::PARTIAL_CONTENT {
        return Err("Dosya erişilebilir değil veya kaynak kontrol isteğini kabul etmedi.".into());
    }

    let mut media = media_info(&response, &url)?;
    if used_range_fallback {
        if response.status() == StatusCode::PARTIAL_CONTENT {
            media.size_bytes = content_range_total(&response);
        }
    }
    Ok(media)
}

#[tauri::command]
async fn start_download(
    request_id: String,
    url: String,
    expected_content_type: String,
    expected_kind: String,
    destination: String,
    on_progress: Channel<DownloadProgress>,
    tasks: State<'_, DownloadTasks>,
) -> Result<(), String> {
    if !is_safe_request_id(&request_id) {
        return Err("İndirme isteği tanınamadı. Yeniden deneyin.".into());
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut active = tasks.0.lock().map_err(|_| "İndirme işlemi başlatılamadı.".to_string())?;
        if active.len() >= MAX_ACTIVE_DOWNLOADS {
            return Err("Aynı anda en fazla üç indirme yapılabilir.".into());
        }
        if active.contains_key(&request_id) {
            return Err("Bu indirme zaten başlatılmış.".into());
        }
        active.insert(request_id.clone(), Arc::clone(&cancel_flag));
    }

    let result = download_to_path(
        &url,
        &expected_content_type,
        &expected_kind,
        PathBuf::from(destination),
        &request_id,
        cancel_flag,
        on_progress,
    ).await;
    if let Ok(mut active) = tasks.0.lock() {
        active.remove(&request_id);
    }
    result
}

#[tauri::command]
fn cancel_download(request_id: String, tasks: State<'_, DownloadTasks>) -> Result<(), String> {
    let active = tasks.0.lock().map_err(|_| "İndirme iptal edilemedi.".to_string())?;
    if let Some(cancel_flag) = active.get(&request_id) {
        cancel_flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

async fn download_to_path(
    raw_url: &str,
    expected_content_type: &str,
    expected_kind: &str,
    destination: PathBuf,
    request_id: &str,
    cancel_flag: Arc<AtomicBool>,
    on_progress: Channel<DownloadProgress>,
) -> Result<(), String> {
    let source_url = validate_public_https_url(raw_url).await?.0;
    let response = request_with_redirects(source_url, Method::GET, false, None, Some(cancel_flag.as_ref())).await?;
    if response.status() != StatusCode::OK {
        return Err("Kaynak dosyayı göndermedi. Bağlantıyı ve indirme iznini kontrol edin.".into());
    }
    let actual_media = media_info(&response, raw_url)?;
    let expected_is_generic = is_generic_content_type(expected_content_type) ||
        expected_content_type == format!("{expected_kind}/*");
    if actual_media.kind != expected_kind ||
        (!expected_is_generic && actual_media.content_type != expected_content_type) {
        return Err("Dosyanın türü kontrol sırasında değişti. Güvenlik için indirme durduruldu.".into());
    }

    let total_bytes = response.content_length();
    let file_name = destination.file_name().and_then(|name| name.to_str()).unwrap_or("medya-dosyasi");
    let temporary_path = destination.with_file_name(format!(".{file_name}.{request_id}.part"));
    let mut file = tokio::fs::File::create(&temporary_path).await
        .map_err(|_| "Seçilen konumda dosya oluşturulamadı. Klasör iznini kontrol edin.".to_string())?;
    let mut response = response;
    let mut received_bytes: u64 = 0;

    let result = async {
        loop {
            let next_chunk = tokio::select! {
                chunk = response.chunk() => chunk.map_err(|_| "İndirme bağlantısı kesildi. Daha sonra yeniden deneyin.".to_string())?,
                _ = tokio::time::sleep(Duration::from_millis(120)) => {
                    if cancel_flag.load(Ordering::Relaxed) {
                        return Err("İndirme iptal edildi.".to_string());
                    }
                    continue;
                }
            };
            let Some(chunk) = next_chunk else { break; };
            file.write_all(&chunk).await.map_err(|_| "Dosya seçilen konuma yazılamadı.".to_string())?;
            received_bytes = received_bytes.saturating_add(chunk.len() as u64);
            let _ = on_progress.send(DownloadProgress {
                received_bytes,
                total_bytes,
                status: "downloading".into(),
            });
        }
        if cancel_flag.load(Ordering::Relaxed) {
            return Err("İndirme iptal edildi.".to_string());
        }
        if received_bytes == 0 {
            return Err("Kaynak boş bir dosya gönderdi.".to_string());
        }
        file.flush().await.map_err(|_| "İndirme dosyası tamamlanamadı.".to_string())?;
        Ok(())
    }.await;
    drop(file);

    if let Err(error) = result {
        let _ = tokio::fs::remove_file(&temporary_path).await;
        return Err(error);
    }

    let backup_path = destination.with_file_name(format!(".{file_name}.{request_id}.backup"));
    let has_existing_destination = destination.exists();
    if has_existing_destination && tokio::fs::rename(&destination, &backup_path).await.is_err() {
        let _ = tokio::fs::remove_file(&temporary_path).await;
        return Err("Var olan dosya değiştirilemedi. Başka bir konum seçin.".into());
    }
    if tokio::fs::rename(&temporary_path, &destination).await.is_err() {
        if has_existing_destination {
            let _ = tokio::fs::rename(&backup_path, &destination).await;
        }
        let _ = tokio::fs::remove_file(&temporary_path).await;
        return Err("Dosya seçilen konuma taşınamadı. Başka bir konum seçin.".into());
    }
    if has_existing_destination {
        let _ = tokio::fs::remove_file(&backup_path).await;
    }
    let _ = on_progress.send(DownloadProgress {
        received_bytes,
        total_bytes,
        status: "completed".into(),
    });
    Ok(())
}

fn media_info(response: &Response, source_url: &str) -> Result<MediaInfo, String> {
    let content_type = response.headers().get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let final_url = response.url();
    let extension = extension_from_url(final_url).unwrap_or_default().to_ascii_lowercase();
    let extension_kind = kind_from_extension(final_url);
    let content_kind = kind_from_content_type(&content_type);
    if !extension.is_empty() && (extension_kind.is_none() ||
        (content_kind.is_some() && !is_content_type_compatible(&extension, &content_type))) {
        return Err("Dosya uzantısı ile medya türü uyuşmuyor.".into());
    }
    let kind = content_kind
        .or_else(|| if is_generic_content_type(&content_type) { kind_from_extension(final_url) } else { None })
        .ok_or_else(|| "Bu bağlantı doğrudan desteklenen bir medya dosyası değil.".to_string())?;
    let file_name = media_file_name(final_url);

    Ok(MediaInfo {
        title: file_name.clone(),
        file_name,
        kind: kind.into(),
        content_type: if content_type.is_empty() { format!("{kind}/*") } else { content_type },
        size_bytes: response.content_length(),
        source_url: source_url.to_string(),
    })
}

fn content_range_total(response: &Response) -> Option<u64> {
    let value = response.headers().get(header::CONTENT_RANGE)?.to_str().ok()?;
    let (_, total) = value.rsplit_once('/')?;
    if total == "*" { return None; }
    total.parse().ok()
}

async fn request_with_redirects(
    start_url: Url,
    method: Method,
    use_range: bool,
    timeout: Option<Duration>,
    cancel_flag: Option<&AtomicBool>,
) -> Result<Response, String> {
    let mut current_url = start_url;
    for redirect_count in 0..=MAX_REDIRECTS {
        let (validated_url, addresses) = validate_public_https_url(current_url.as_str()).await?;
        let host = validated_url.host_str().ok_or_else(|| "Bağlantıda bir sunucu adı bulunamadı.".to_string())?;
        if is_unsupported_platform_host(host) {
            return Err("Bu platformda doğrudan indirme desteklenmiyor.".into());
        }
        let client = create_http_client(timeout, host, &addresses)?;
        let mut request = client.request(method.clone(), validated_url.clone());
        if use_range {
            request = request.header(header::RANGE, "bytes=0-0");
        }
        let response_result = if let Some(cancel_flag) = cancel_flag {
            tokio::select! {
                response = request.send() => response,
                _ = wait_for_cancel(cancel_flag) => return Err("İndirme iptal edildi.".into()),
            }
        } else {
            request.send().await
        };
        let response = response_result
            .map_err(|_| "Kaynağa güvenli bağlantı kurulamadı. Adresi ve internet bağlantınızı kontrol edin.".to_string())?;
        if response.status().is_redirection() {
            if redirect_count == MAX_REDIRECTS {
                return Err("Kaynak çok fazla yönlendirme yaptı; istek durduruldu.".into());
            }
            let location = response.headers().get(header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or_else(|| "Kaynağın yönlendirme adresi geçerli değil.".to_string())?;
            current_url = response.url().join(location)
                .map_err(|_| "Kaynağın yönlendirme adresi geçerli değil.".to_string())?;
            continue;
        }
        return Ok(response);
    }
    Err("Kaynak çok fazla yönlendirme yaptı; istek durduruldu.".into())
}

async fn wait_for_cancel(cancel_flag: &AtomicBool) {
    loop {
        if cancel_flag.load(Ordering::Relaxed) { return; }
        tokio::time::sleep(Duration::from_millis(120)).await;
    }
}

async fn validate_public_https_url(raw_url: &str) -> Result<(Url, Vec<SocketAddr>), String> {
    let url = Url::parse(raw_url)
        .map_err(|_| "Bağlantı biçimi geçerli değil. Tam HTTPS adresini kullanın.".to_string())?;
    if url.scheme() != "https" || url.username() != "" || url.password().is_some() || url.port().is_some_and(|port| port != 443) {
        return Err("Yalnızca standart HTTPS adresleri kabul ediliyor.".into());
    }
    let host = url.host_str().ok_or_else(|| "Bağlantıda bir sunucu adı bulunamadı.".to_string())?;
    let normalized_host = host.trim_end_matches('.').to_lowercase();
    if normalized_host == "localhost" || normalized_host.ends_with(".localhost") || normalized_host.ends_with(".local") || normalized_host.ends_with(".internal") {
        return Err("Yerel ağ veya bu cihazdaki adresler güvenlik nedeniyle kabul edilmiyor.".into());
    }
    if let Some(address) = parse_ip_host(host) {
        if !is_public_ip(address) {
            return Err("Yerel veya özel ağ adreslerine erişim engellendi.".into());
        }
        return Ok((url, Vec::new()));
    }

    let resolved_addresses = tokio::net::lookup_host((host, 443)).await
        .map_err(|_| "Sunucu adresi çözümlenemedi. Bağlantıyı kontrol edin.".to_string())?;
    let addresses: Vec<SocketAddr> = resolved_addresses.collect();
    if addresses.is_empty() || addresses.iter().any(|address| !is_public_ip(address.ip())) {
        return Err("Sunucu yerel veya özel bir ağa yöneldiği için istek durduruldu.".into());
    }
    Ok((url, addresses))
}

fn create_http_client(timeout: Option<Duration>, host: &str, addresses: &[SocketAddr]) -> Result<Client, String> {
    let mut builder = Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(18))
        .user_agent("VideoIndirmece/0.1");
    if parse_ip_host(host).is_none() {
        builder = builder.resolve_to_addrs(host, addresses);
    }
    if let Some(timeout) = timeout {
        builder = builder.timeout(timeout);
    }
    builder.build().map_err(|_| "Güvenli bağlantı başlatılamadı.".into())
}

fn parse_ip_host(host: &str) -> Option<IpAddr> {
    let address = host.strip_prefix('[').and_then(|value| value.strip_suffix(']')).unwrap_or(host);
    address.parse().ok()
}

fn is_public_ip(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(ipv4) => is_public_ipv4(ipv4),
        IpAddr::V6(ipv6) => is_public_ipv6(ipv6),
    }
}

fn is_public_ipv4(address: Ipv4Addr) -> bool {
    let [first, second, third, _] = address.octets();
    !address.is_private() && !address.is_loopback() && !address.is_link_local() &&
        !address.is_broadcast() && !address.is_unspecified() && !address.is_multicast() &&
        !(first == 100 && (64..=127).contains(&second)) &&
        !(first == 192 && second == 0 && (third == 0 || third == 2)) &&
        !(first == 192 && second == 88 && third == 99) &&
        !(first == 198 && (second == 18 || second == 19 || second == 51)) &&
        !(first == 203 && second == 0 && third == 113)
}

fn is_public_ipv6(address: Ipv6Addr) -> bool {
    let segments = address.segments();
    let first_segment = segments[0];
    let second_segment = segments[1];
    let is_ipv4_mapped = segments[..5].iter().all(|segment| *segment == 0) && segments[5] == 0xffff;
    let is_ipv4_compatible = segments[..6].iter().all(|segment| *segment == 0);
    if is_ipv4_mapped {
        return address.to_ipv4().is_some_and(is_public_ipv4);
    }
    if is_ipv4_compatible {
        return false;
    }
    !address.is_loopback() && !address.is_unspecified() && !address.is_multicast() &&
        !address.is_unicast_link_local() && !(0xfec0..=0xfeff).contains(&first_segment) &&
        !(first_segment == 0x2001 && second_segment == 0x0db8) &&
        !(first_segment == 0x0064 && second_segment == 0xff9b) && first_segment != 0x2002 &&
        (first_segment & 0xfe00) != 0xfc00
}

fn kind_from_content_type(content_type: &str) -> Option<&'static str> {
    if ["video/mp4", "video/webm", "video/quicktime", "video/x-matroska", "video/x-msvideo", "video/x-m4v"].contains(&content_type) { return Some("video"); }
    if ["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/x-wav", "audio/flac", "audio/opus"].contains(&content_type) { return Some("audio"); }
    if ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"].contains(&content_type) { return Some("image"); }
    None
}

fn is_unsupported_platform_host(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    [
        "youtube.com", "youtu.be", "youtube-nocookie.com", "instagram.com", "tiktok.com",
        "googlevideo.com", "ytimg.com", "tiktokcdn.com", "tiktokv.com", "byteoversea.com",
        "cdninstagram.com", "facebook.com", "fb.watch", "fbcdn.net", "vimeo.com", "vimeocdn.com",
        "dailymotion.com", "twitch.tv", "ttvnw.net", "x.com", "twitter.com", "soundcloud.com", "spotify.com",
        "reddit.com", "redd.it", "v.redd.it", "linkedin.com", "pinterest.com", "pin.it", "pinimg.com",
        "snapchat.com", "telegram.org", "t.me", "discord.com", "discordapp.com", "tumblr.com", "bsky.app", "threads.net",
    ]
    .iter()
    .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
}

fn is_generic_content_type(content_type: &str) -> bool {
    content_type.is_empty() || content_type == "application/octet-stream" || content_type == "binary/octet-stream"
}

fn kind_from_extension(url: &Url) -> Option<&'static str> {
    match extension_from_url(url)?.to_ascii_lowercase().as_str() {
        "mp4" | "webm" | "mov" | "m4v" | "mkv" | "avi" => Some("video"),
        "mp3" | "m4a" | "aac" | "ogg" | "oga" | "wav" | "flac" | "opus" => Some("audio"),
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "avif" => Some("image"),
        _ => None,
    }
}

fn extension_from_url(url: &Url) -> Option<&str> {
    let file_name = url.path_segments()?.next_back()?;
    let (base, extension) = file_name.rsplit_once('.')?;
    if base.is_empty() || extension.is_empty() { return None; }
    Some(extension)
}

fn is_content_type_compatible(extension: &str, content_type: &str) -> bool {
    match extension {
        "mp4" => content_type == "video/mp4",
        "webm" => content_type == "video/webm",
        "mov" => content_type == "video/quicktime" || content_type == "video/mp4",
        "m4v" => content_type == "video/x-m4v" || content_type == "video/mp4",
        "mkv" => content_type == "video/x-matroska",
        "avi" => content_type == "video/x-msvideo",
        "mp3" => content_type == "audio/mpeg",
        "m4a" => content_type == "audio/mp4",
        "aac" => content_type == "audio/aac",
        "ogg" | "oga" => content_type == "audio/ogg",
        "wav" => content_type == "audio/wav" || content_type == "audio/x-wav",
        "flac" => content_type == "audio/flac",
        "opus" => content_type == "audio/opus" || content_type == "audio/ogg",
        "jpg" | "jpeg" => content_type == "image/jpeg",
        "png" => content_type == "image/png",
        "gif" => content_type == "image/gif",
        "webp" => content_type == "image/webp",
        "avif" => content_type == "image/avif",
        _ => false,
    }
}

fn media_file_name(url: &Url) -> String {
    let final_segment = url.path_segments().and_then(|mut segments| segments.next_back()).unwrap_or("");
    let safe_name: String = final_segment.chars()
        .map(|character| if character.is_control() || "<>:\"/\\|?*".contains(character) { '_' } else { character })
        .take(120)
        .collect();
    if safe_name.is_empty() { "medya-dosyasi".into() } else { safe_name }
}

fn is_safe_request_id(request_id: &str) -> bool {
    !request_id.is_empty() && request_id.len() <= 64 && request_id.chars().all(|character| character.is_ascii_alphanumeric() || character == '-')
}

pub fn run() {
    tauri::Builder::default()
        .manage(DownloadTasks::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![inspect_media, start_download, cancel_download])
        .run(tauri::generate_context!())
        .expect("tauri uygulaması başlatılamadı");
}
