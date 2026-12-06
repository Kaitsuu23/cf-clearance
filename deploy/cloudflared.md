# Cloudflare Tunnel — solver.dhiksn.my.id

Tunnel: `48d3c9a6-891e-4253-a75e-47c7e5035471`
App jalan di: `http://localhost:3001`

## 1. Tambahin route DNS (sekali saja)

```bash
cloudflared tunnel route dns 48d3c9a6-891e-4253-a75e-47c7e5035471 solver.dhiksn.my.id
```

## 2. Edit /etc/cloudflared/config.yml

Tambahin rule ini di ingress, **sebelum** rule fallback `- service: http_status:404`:

```yaml
  - hostname: solver.dhiksn.my.id
    service: http://localhost:3001
```

Jadi lengkapnya:

```yaml
tunnel: 48d3c9a6-891e-4253-a75e-47c7e5035471
credentials-file: /home/andhika/.cloudflared/48d3c9a6-891e-4253-a75e-47c7e5035471.json

ingress:
  - hostname: api.dhiksn.my.id
    service: http://localhost:3000
  - hostname: sync.dhiksn.my.id
    service: http://localhost:8080
  - hostname: anicchi.dhiksn.my.id
    service: http://localhost:4000
  - hostname: manga.dhiksn.my.id
    service: http://localhost:3002
  - hostname: seinen.dhiksn.my.id
    service: http://localhost:5000
  - hostname: solver.dhiksn.my.id      # << BARU
    service: http://localhost:3001    # << BARU
  - service: http_status:404
```

## 3. Restart cloudflared

```bash
sudo systemctl restart cloudflared
# atau kalau jalan manual:
cloudflared tunnel run 48d3c9a6-891e-4253-a75e-47c7e5035471
```

## 4. Cek

```bash
curl -s https://solver.dhiksn.my.id/api/health
```

## Catatan

- **100 detik limit**: Cloudflare edge nutup request > 100s (HTTP 524). Makanya
  `SOLVER_MAX_WAIT_MS=90000` di PM2 env. Jangan dinaikin di atas 100000.
- `app.set('trust proxy', 1)` sudah diset, dan cloudflared meneruskan
  `X-Forwarded-For` dari `CF-Connecting-IP`, jadi rate limiter membatasi
  IP asli client, bukan IP tunnel.
- Kalau tunnel dimanage lewat Zero Trust dashboard (bukan config file lokal),
  tambahkan public hostname `solver.dhiksn.my.id` → `http://localhost:3001`
  di dashboard, lalu hapus ingress rule lokal buat hostname itu (jangan dobel).
