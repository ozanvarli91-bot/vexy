# VEXY — AI Kontrol Merkezi

Node.js + Express + SQLite + WebSocket. Kullanıcı girişi, kalıcı veritabanı, canlı sohbet, gerçek AI (Claude API veya Ollama) ve kontrol paneli içerir.

## Yerelde çalıştır
    npm install
    ANTHROPIC_API_KEY=sk-ant-... npm start      # Windows PowerShell: $env:ANTHROPIC_API_KEY="..."; npm start
Sonra http://localhost:3000 adresini aç, kayıt ol.

## AI bağlantısı
- **Claude:** `ANTHROPIC_API_KEY` ortam değişkeni (console.anthropic.com). Model: `AI_MODEL` (varsayılan claude-sonnet-5-5).
- **Ollama:** `OLLAMA_URL=http://localhost:11434` ve `OLLAMA_MODEL=llama3.1`. Sunucu Ollama'ya erişebilmeli; site internette Render gibi bir yerdeyse bilgisayarındaki Ollama'ya ulaşamaz (tünel gerekir). Yerelde çalıştırırken sorunsuzdur.

## İnternette yayınla (Render)
Netlify Drop yalnızca statik dosya barındırır; bu proje bir sunucu gerektirir, o yüzden Netlify'da çalışmaz.
1. Klasörü GitHub'a yükle.
2. render.com → New → Blueprint → repo'yu seç (`render.yaml` otomatik okunur).
3. `ANTHROPIC_API_KEY` değerini panelden gir. Deploy bitince sana `https://vexy.onrender.com` gibi bir adres verir.
- Veritabanı `/data` diskinde saklanır (kalıcı disk ücretli plandadır). Disk olmazsa her deploy'da kullanıcılar ve mesajlar sıfırlanır.
- Railway, Fly.io veya kendi VPS'in de olur: `Dockerfile` hazır, `/data` klasörünü kalıcı volume yap.
- Üretimde HTTPS arkasında çalıştır (Render otomatik verir).

## Güvenlik notları
Şifreler bcrypt ile saklanır, oturum httpOnly çerezdedir, giriş/AI/sohbet için hız sınırı vardır. API anahtarını asla tarayıcı koduna veya GitHub'a koyma; yalnızca sunucu ortam değişkeninde dursun.
