# Video İndirmece

Türkçe arayüzlü, doğrudan medya dosyası bağlantılarını kontrol eden React/TypeScript ürünü. Aynı arayüz webde statik site olarak, Windows ve macOS'ta Tauri 2 masaüstü uygulaması olarak çalışır.

## Uygulama planı ve mimari

1. Ortak React arayüzü ve URL doğrulamasını kur.
2. Yalnızca HTTPS üzerindeki doğrudan video, ses ve görsel dosyalarını destekle; bilinen platform sayfalarını açıkça reddet.
3. Webde indirmeyi tarayıcının CORS kurallarına bırak; masaüstünde yönlendirmeleri doğrulayan Rust indirme akışını, ilerlemeyi, iptali ve kullanıcı seçimini ekle.
4. GitHub Pages web derlemesi ve elle başlatılan taslak masaüstü sürüm iş akışı ekle.

`src/lib/media.ts` ortak bağlantı doğrulamasını, kaynak sınıflandırmasını ve web kontrolünü; `src/lib/download.ts` ortam seçimini ve indirme durumlarını yönetir. Tauri tarafındaki `src-tauri/src/lib.rs`, HTTPS bağlantılarını ve her yönlendirme hedefini kontrol eder, yalnızca medya türlerini kabul eder ve indirmeyi kullanıcının seçtiği dosyaya akış halinde yazar. Web ve masaüstü arayüzleri aynı React bileşenlerini kullanır. Statik web sürümü herhangi bir sunucu veya proxy gerektirmez.

## Kullanım sınırları

- Yalnızca indirme hakkınız olan içerikleri indirin. Başlatmadan önce izin onayı istenir.
- Instagram, YouTube, TikTok ve benzeri platform sayfalarından medya çıkarılmaz. Resmi ve izinli bir indirme yöntemi yoksa platformun kendi sayfasına yönlendirilir.
- DRM, oturum açma, ücretli/özel erişim, çerez veya erişim koruması aşılmaz; hesap bilgisi ya da tarayıcı profili toplanmaz.
- Yalnızca HTTPS ve doğrudan video, ses veya görsel dosyaları desteklenir. Masaüstü uygulaması özel/yerel ağ IP adreslerini ve güvenli olmayan yönlendirmeleri reddeder.
- Web sürümü dosyayı sunucuya göndermez. CORS izin vermiyorsa indirme durdurulur ve kaynak sayfasına yönlendirme sunulur. Tarayıcı indirmeleri 200 MB ile sınırlıdır; büyük dosyalar için masaüstü sürümünü kullanın.
- Masaüstü indirmeleri yalnızca kaydetme iletişim kutusunda kullanıcı bir konum seçtikten sonra başlar; geçici dosyalar tamamlanmamış indirmelerde silinir.
- Bağlantılar yerel günlük veya depolama alanına yazılmaz. İstek hataları arayüzde gizli sorgu parametrelerini göstermeyecek şekilde genelleştirilir.

## Web sitesini yerelde açma

Node.js 22 ve npm kurulu olmalı:

```bash
npm install
npm run dev
```

Vite adresi terminalde görünür (varsayılan: `http://127.0.0.1:1420`). Statik üretim için `npm run build`, üretilen `dist/` klasörünü yerelde görmek için `npm run preview` kullanın.

Web indirme düğmeleri, derleme sırasında `VITE_RELEASES_URL` değerini kullanır. GitHub Actions Pages iş akışı bunu otomatik olarak mevcut deponun Releases sayfasına ayarlar. Yerel derlemede bu değişken yoksa düğmeler devre dışı kalır; dağıtıma ait sahte bir GitHub adresi gösterilmez.

## Windows ve macOS uygulaması

Rust stable, Node.js 22 ve Tauri'nin işletim sistemi gereksinimlerini kurun. İlk çalıştırmada simgeleri üretin:

```bash
npm install
npm run tauri -- icon src-tauri/app-icon.svg
```

Geliştirme için:

```bash
npm run tauri -- dev
```

Yerel paketleri üretmek için:

```bash
npm run tauri -- build
```

Windows, `.msi` ve `.exe` kurulum paketlerini; macOS, `.dmg` paketini üretir. macOS paketinde kimliği doğrulanmış geliştirici imzası veya noter onayı bulunmaz; ilk açılışta güvenlik uyarısı çıkabilir. Tauri için ayarlanan `-` ad-hoc imza geliştirici kimliği yerine geçmez. Windows paketleri de imzasızdır ve SmartScreen uyarısı gösterebilir.

İmzalama bu depoda yapılandırılmadı. Apple imzası/noter onayı eklemek için GitHub Actions'ta base64 `.p12` sertifikası, sertifika parolası, Apple ID/app-specific password ve Team ID sırları; macOS keychain'e sertifikayı aktaran adım gerekir. Windows imzası için `.pfx` sertifikası ve parolası gerekir; Tauri yapılandırmasına sertifika parmak izi, özet algoritması ve sertifika sağlayıcısının zaman damgası URL'si girilmelidir. Gerekli gerçek sertifika ve hesap bilgileri olmadan örnek sır veya sahte sertifika ayarı eklenmedi. Bu sırları kaynak koda koymayın.

## GitHub Pages ve Releases kurulumu

1. Depoyu GitHub'a aktardıktan sonra **Settings → Pages → Build and deployment → Source → GitHub Actions** seçin. `main` dalına gönderilen değişiklikler Pages iş akışını tetikler. Web sitesi depo adını temel yol olarak kullanır.
2. **Actions → Windows ve macOS paketlerini hazırla → Run workflow** adımlarını izleyip sürüm numarasını `0.1.0` biçiminde girin. İş akışı Windows ve macOS paketlerini oluşturur ve GitHub Releases'te **taslak** yayın hazırlar. Sürümü yayımlamadan önce GitHub'da taslağı gözden geçirip yayımlayın.
3. İmzalama sırları kurulmadıysa paketler imzasız olur ve işletim sistemi uyarısı gösterebilir. İmza/noter sırları yokken imza varmış gibi gösterilmez.

Bu depo şu anda GitHub'a bağlı değilse Releases bağlantısı, Actions derlemesinde `github.repository` üzerinden oluşturulur. Kaynak dosyaları bu projeyi GitHub'a push etmez veya kendiliğinden yayın oluşturmaz.

## Dağıtım iş akışları

- `.github/workflows/pages.yml`: web üretimini yapar ve GitHub Pages'e aktarır.
- `.github/workflows/release.yml`: elle başlatıldığında iki masaüstü platformunda derler ve imzalama sırlarına ihtiyaç duymadan bir taslak Release oluşturur.
