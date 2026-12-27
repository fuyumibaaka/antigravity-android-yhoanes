# AGY Custom Models + Antigravity-Manager CI Pack (GitHub Actions)

Drop-in patch pack for a fork of `Yhoanes/antigravity-android` that builds an APK via GitHub Actions with:

- Custom OpenAI-compatible **Base URL + API Key** settings (`⚙ Providers` / `Ctrl+Shift+M`)
- Auto-scan `GET {baseUrl}/models` with refresh button (`↻`) inside the `Model` picker
- Provider badges (`DS`, `GP`, `CL`, `GM`, `GL`, `MM`, `MS`, `AI`)
- `Thinking effort` submenu (`Low`, `Medium`, `High`, `Extra`, `Max`)
- Bundled **`lbjlaq/Antigravity-Manager`** headless ARM64 binary (`antigravity-server-android-arm64.tar.gz`) when `bundle_manager=true`
- Local CORS-free proxy (`env/custom_model_proxy.py`, binds `127.0.0.1:8046`)
- Control helper (`env/agy-manager-ctl.sh`) for starting/stopping both services with `ABV_BIND_LOCAL_ONLY=1` and auto-generated `ABV_API_KEY`

## Files

- `.github/workflows/build-custom-models.yml` — GitHub Actions workflow (bundles `antigravity-server`, applies UI patch, runs `bash build.sh`, uploads `.apk` + `SHA256SUMS.txt`).
- `patches/apply_custom_models.py` — idempotently registers `custom_models.js` in `web/src.manifest` and `web/index.html`.
- `web/src/patches/custom_models.js` — WebView UI overlay.
- `env/custom_model_proxy.py` — local proxy for CORS-free `/scan` and `/v1/chat/completions`.
- `env/agy-manager-ctl.sh` — start/stop/status/key helper for both services.

## Build APK via GitHub Actions

1. Fork `https://github.com/Yhoanes/antigravity-android`.
2. Copy `.github/`, `patches/apply_custom_models.py`, `web/src/patches/custom_models.js`, `env/custom_model_proxy.py`, and `env/agy-manager-ctl.sh` into your fork root.
3. Commit and push to `main`.
4. Open **Actions → Build Antigravity Custom Models APK → Run workflow**.
5. Pick `edition` (`standard`, `bypass`, or `both`) and keep `bundle_manager` checked.
6. Download `antigravity-custom-models-apk` artifact (`.apk` + `SHA256SUMS.txt`).

## Run on Android After Installing APK

```bash
bash env/agy-manager-ctl.sh start
bash env/agy-manager-ctl.sh key
```

In the app, tap `⚙ Providers`, enable **`Antigravity-Manager (Local)`** (`http://127.0.0.1:8045/v1`), paste the key from `key`, and tap **↻ Scan All Models** (or add any custom OpenAI-compatible provider URL + API key).
