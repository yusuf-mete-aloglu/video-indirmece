# Video bağlantısı üzerinden medya indirme ürünü — geliştirme promptu

Mevcut depoyu incele ve Windows, macOS ve web üzerinde çalışan bir ürün geliştir. Önce mevcut dosyaları ve araç zincirini kontrol et; çalışan bir proje varsa onu koruyup devam et. Boş depoysa şu mimariyle başla:

- Masaüstü uygulaması: Tauri 2, React ve TypeScript. Windows ve macOS için yerel uygulama paketleri üret.
- Web uygulaması: React ve TypeScript ile statik bir site; GitHub Pages üzerinden yayımlanabilir olsun.
- İki arayüz de ortak tasarım dilini ve mümkün olan yerlerde ortak doğrulama/arayüz kodunu kullansın.
- Web sitesindeki “İndir” düğmeleri masaüstü kurulum dosyalarını GitHub Releases sayfasından alsın. Web sitesi kendisini masaüstü uygulaması gibi göstermesin.

## Ürün amacı

Kullanıcının yapıştırdığı bir medya bağlantısını kontrol edip, yalnızca indirilmesine izin verilen içeriklerde indirme akışını başlatan anlaşılır bir uygulama oluştur. Arayüz Türkçe olsun; mobil ve masaüstü ekranlara uyum sağlasın. İlk ekranda bağlantı alanı, “Bağlantıyı kontrol et” düğmesi, kısa kullanım açıklaması ve Windows/macOS uygulama indirme bağlantıları bulunsun.

Kullanıcı bağlantıyı yapıştırınca:

1. URL biçimini ve desteklenen kaynağı doğrula.
2. İçerik için yasal ve platform kurallarına uygun indirme yöntemi varsa başlık, tür ve erişilebilir kalite gibi bilgileri göster.
3. Kullanıcı indirmeyi başlatabilsin, iptal edebilsin ve ilerlemeyi görebilsin.
4. Kaynak desteklenmiyorsa veya izinli bir indirme yöntemi yoksa nedenini kısaca açıkla ve kullanıcıyı platformun kendi sayfasına yönlendir.
5. Hata mesajları Türkçe, somut ve kullanıcıya yardımcı olsun.

## İzin ve platform kuralları

- Yalnızca kullanıcının sahibi olduğu, indirme izni bulunan veya platformun resmi olarak indirmeyi desteklediği içerikler için indirme akışı sağla.
- Platformun resmi API veya belgelenmiş izinli yöntemi indirmeyi desteklemiyorsa o platform için indirme özelliği uydurma; “Bu kaynakta doğrudan indirme desteklenmiyor” açıklaması göster.
- DRM'yi, oturum açma/paywall kısıtlarını, özel içerik erişimini, platformun erişim kontrollerini, hız sınırlarını veya bot korumalarını aşma.
- Çerez, parola, oturum belirteci ya da tarayıcı profilini toplama veya çıkarma. Kullanıcıdan platform hesabı bilgisi isteme.
- Oynatıcı akışlarını, imzalı istekleri veya korumalı medya akışlarını tersine mühendislikle çözme.
- İndirme yalnızca platform kuralları, telif hakkı ve kullanıcının yetkisiyle uyumluysa sunulsun. Belirsiz durumda güvenli biçimde indirmeyi reddet ve resmi seçeneğe yönlendir.
- Desteklenebilen ilk sürümü doğrudan medya dosyası bağlantıları ve resmi/izinli indirme uçlarıyla sınırla. Instagram, YouTube veya benzeri bir platformda resmi, izinli indirme yöntemi yoksa o platformdan indirmeyi deneme.

## Web ve masaüstü davranışı

- GitHub Pages sunucu çalıştırmaz. Web sürümünü statik, istemci taraflı bir arayüz olarak tasarla; uzak sunucu proxy'si veya indirme servisi varsayma.
- Web tarayıcısı CORS veya kaynak kısıtları nedeniyle dosyaya erişemiyorsa kısıtlamayı aşmaya çalışma; nedeni göster ve izinli resmi bağlantıyı sun.
- Tauri uygulamasında indirmeyi yerel dosya kaydetme akışına bağla. İndirme klasörünü kullanıcı seçsin; dosyaları sessizce veya beklenmedik bir konuma kaydetme.
- Ortak arayüzde bağlantı kontrolü, destek durumu, ilerleme, iptal ve hata durumları açıkça görünsün.
- Yalnızca HTTPS URL'lerini kabul et; javascript:, file:, data: ve geçersiz URL'leri reddet. URL ve yönlendirme hedeflerini doğrula.
- Günlüklerde tam bağlantıyı, özel sorgu parametrelerini veya kullanıcıya ait gizli verileri yazma. Gizli anahtarları kaynak koda koyma.

## Görsel tasarım ve erişilebilirlik

Temiz, sade ve güven veren bir arayüz hazırla. Türkçe etiketler kullan; klavye ile kullanım, görünür odak durumu, yeterli renk karşıtlığı ve ekran okuyucu etiketlerini gözet. Mobilde bağlantı alanı ve ana eylem kolayca kullanılabilsin. İlerleme çubuğu, boş durum, hatalı bağlantı, desteklenmeyen kaynak ve başarılı indirme durumlarını tasarla.

## Dağıtım

- GitHub Pages için yayımlanabilir web derlemesi ve uygun GitHub Actions iş akışı hazırla.
- Windows ve macOS masaüstü derlemeleri için GitHub Actions yapılandırmasını ekle; paketleri GitHub Releases üzerinden dağıtılacak biçimde hazırla.
- Apple imzalama/notarizasyon veya Windows imzalama sırları yoksa bunları sahte değerlerle doldurma; gerekli ayarları kısa bir README bölümünde açıkla.
- Gizli anahtarları ve imzalama sırlarını depoya ekleme.
- Kullanıcı onayı olmadan GitHub'a push yapma, yayın oluşturma veya yayınlama.

## Çalışma şekli ve teslim

Başlamadan önce mevcut depoyu ve yönergeleri incele. Ardından kısa bir uygulama planı çıkar ve mimari kararları README'de açıkla. Özellikleri küçük, anlaşılır parçalara böl; mevcut yapıyı gereksiz yere değiştirme. Sonunda değişen dosyaları, web sitesini yerelde nasıl açacağımı, Windows/macOS paketlerinin nasıl üretileceğini ve GitHub Pages/Releases kurulumu için gerekenleri Türkçe özetle. Bu projede indirme izni olmayan platformları destekliyormuş gibi göstermemelisin.
