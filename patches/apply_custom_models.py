#!/usr/bin/env python3
"""Idempotently wire Custom Native LLM Gateway (AGY_LLM_GATEWAY_*) + WebView UI
into Yhoanes/antigravity-android.

Patches:
1. web/src.manifest + web/index.html -> registers custom_models.js
2. app/src/main/java/com/agy/core/CoreEnvironment.java -> reads
   $HOME/.antigravity_tools/gateway.json and sets AGY_LLM_GATEWAY_* env vars
   natively for language_server when enabled.
3. app/src/main/java/com/agy/bridge/AndroidBridge.java -> adds
   getLlmGatewayJson() and setLlmGatewayAuth(authToken, json).
4. app/src/main/java/com/agy/ui/webview/AppHtmlInjector.java -> exposes
   window.Android.getLlmGatewayJson() and window.Android.setLlmGateway(json).
"""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "web" / "src.manifest"
INDEX_HTML = ROOT / "web" / "index.html"
PATCH_JS = ROOT / "web" / "src" / "patches" / "custom_models.js"
CORE_ENV = ROOT / "app" / "src" / "main" / "java" / "com" / "agy" / "core" / "CoreEnvironment.java"
ANDROID_BRIDGE = ROOT / "app" / "src" / "main" / "java" / "com" / "agy" / "bridge" / "AndroidBridge.java"
HTML_INJECTOR = ROOT / "app" / "src" / "main" / "java" / "com" / "agy" / "ui" / "webview" / "AppHtmlInjector.java"

BUNDLE_BLOCK = (
    "\n"
    "bundle iife patches/custom_models.js\n"
    "src/patches/custom_models.js\n"
)

SCRIPT_TAG = '    <script src="./generated/patches/custom_models.js"></script>\n'
SCRIPT_ANCHOR = '    <script src="/main.js"></script>'

CORE_ENV_CALL = "        applyCustomLlmGateway(files, env);\n"
CORE_ENV_ANCHOR = '        env.remove("LD_PRELOAD");'
CORE_ENV_METHOD = """
    private static void applyCustomLlmGateway(File files, Map<String, String> env) {
        try {
            File cfg = new File(files, ".antigravity_tools/gateway.json");
            if (!cfg.isFile()) {
                return;
            }
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            try (java.io.FileInputStream in = new java.io.FileInputStream(cfg)) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
            }
            String raw = new String(out.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
            org.json.JSONObject j = new org.json.JSONObject(raw);
            if (!j.optBoolean("enabled", false)) {
                return;
            }
            String baseUrl = j.optString("baseUrl", "").trim();
            if (baseUrl.isEmpty()) {
                return;
            }
            while (baseUrl.endsWith("/")) {
                baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
            }
            String apiKey = j.optString("apiKey", "").trim();
            String proto = j.optString("wireProtocol", "openai").trim();
            if (proto.isEmpty()) {
                proto = "openai";
            }
            StringBuilder models = new StringBuilder();
            org.json.JSONArray arr = j.optJSONArray("models");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String m = arr.optString(i, "").trim();
                    if (!m.isEmpty()) {
                        if (models.length() > 0) models.append(",");
                        models.append(m);
                    }
                }
            }
            env.put("AGY_LLM_GATEWAY_URL", baseUrl);
            env.put("AGY_LLM_GATEWAY_WIRE_PROTOCOL", proto);
            if (!apiKey.isEmpty()) {
                env.put("AGY_LLM_GATEWAY_API_KEY", apiKey);
            }
            if (models.length() > 0) {
                env.put("AGY_LLM_GATEWAY_MODELS", models.toString());
            }
            Log.i(TAG, "core env: AGY_LLM_GATEWAY enabled proto=" + proto + " url=" + baseUrl + " models=" + models);
        } catch (Throwable t) {
            Log.w(TAG, "applyCustomLlmGateway failed: " + t.getMessage());
        }
    }
"""

BRIDGE_METHODS = """
    @JavascriptInterface
    public String getLlmGatewayJson() {
        try {
            java.io.File cfg = new java.io.File(appContext.getFilesDir(), ".antigravity_tools/gateway.json");
            if (!cfg.isFile()) return "{\\"enabled\\":false}";
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            try (java.io.FileInputStream in = new java.io.FileInputStream(cfg)) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Throwable t) {
            return "{\\"enabled\\":false}";
        }
    }

    @JavascriptInterface
    public boolean setLlmGatewayAuth(String authToken, String json) {
        if (!isAuthorized(authToken)) return false;
        try {
            org.json.JSONObject parsed = new org.json.JSONObject(json == null ? "{}" : json);
            java.io.File dir = new java.io.File(appContext.getFilesDir(), ".antigravity_tools");
            if (!dir.exists() && !dir.mkdirs()) return false;
            java.io.File cfg = new java.io.File(dir, "gateway.json");
            try (java.io.FileOutputStream fos = new java.io.FileOutputStream(cfg)) {
                fos.write(parsed.toString(2).getBytes(StandardCharsets.UTF_8));
            }
            cfg.setReadable(false, false);
            cfg.setReadable(true, true);
            cfg.setWritable(false, false);
            cfg.setWritable(true, true);
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "setLlmGatewayAuth failed: " + t.getMessage());
            return false;
        }
    }
"""

INJECTOR_ANCHOR = '+ "enterHostMode:function(n){return _nb.enterHostModeAuth(_bt,String(n||\'\'));}"'
INJECTOR_REPL = (
    '+ "enterHostMode:function(n){return _nb.enterHostModeAuth(_bt,String(n||\'\'));},"'
    '\n                    + "getLlmGatewayJson:function(){return _nb.getLlmGatewayJson();},"'
    '\n                    + "setLlmGateway:function(j){return _nb.setLlmGatewayAuth(_bt,String(j||\'{}\'));}"'
)


def patch_manifest() -> None:
    if not MANIFEST.is_file():
        sys.exit(f"missing {MANIFEST}")
    text = MANIFEST.read_text(encoding="utf-8")
    if "bundle iife patches/custom_models.js" in text:
        print("manifest: already registered")
        return
    MANIFEST.write_text(text.rstrip() + "\n" + BUNDLE_BLOCK, encoding="utf-8")
    print("manifest: registered patches/custom_models.js")


def patch_index() -> None:
    if not INDEX_HTML.is_file():
        sys.exit(f"missing {INDEX_HTML}")
    text = INDEX_HTML.read_text(encoding="utf-8")
    if "generated/patches/custom_models.js" in text:
        print("index.html: already injected")
        return
    if SCRIPT_ANCHOR in text:
        text = text.replace(SCRIPT_ANCHOR, SCRIPT_TAG + SCRIPT_ANCHOR, 1)
    elif "</body>" in text:
        text = text.replace("</body>", SCRIPT_TAG + "  </body>", 1)
    else:
        sys.exit("index.html: anchor not found")
    INDEX_HTML.write_text(text, encoding="utf-8")
    print("index.html: injected script tag")


def patch_core_env() -> None:
    if not CORE_ENV.is_file():
        print("CoreEnvironment.java: not found, skipping")
        return
    text = CORE_ENV.read_text(encoding="utf-8")
    if "applyCustomLlmGateway" in text:
        print("CoreEnvironment.java: already patched")
        return
    if CORE_ENV_ANCHOR not in text:
        print("CoreEnvironment.java: anchor not found, skipping")
        return
    text = text.replace(CORE_ENV_ANCHOR, CORE_ENV_ANCHOR + "\n" + CORE_ENV_CALL, 1)
    last_brace = text.rfind("}")
    if last_brace == -1:
        sys.exit("CoreEnvironment.java: closing brace not found")
    text = text[:last_brace] + CORE_ENV_METHOD + "}\n"
    CORE_ENV.write_text(text, encoding="utf-8")
    print("CoreEnvironment.java: patched AGY_LLM_GATEWAY_* loader")


def patch_android_bridge() -> None:
    if not ANDROID_BRIDGE.is_file():
        print("AndroidBridge.java: not found, skipping")
        return
    text = ANDROID_BRIDGE.read_text(encoding="utf-8")
    if "setLlmGatewayAuth" in text:
        print("AndroidBridge.java: already patched")
        return
    last_brace = text.rfind("}")
    if last_brace == -1:
        sys.exit("AndroidBridge.java: closing brace not found")
    text = text[:last_brace] + BRIDGE_METHODS + "}\n"
    ANDROID_BRIDGE.write_text(text, encoding="utf-8")
    print("AndroidBridge.java: added getLlmGatewayJson / setLlmGatewayAuth")


def patch_html_injector() -> None:
    if not HTML_INJECTOR.is_file():
        print("AppHtmlInjector.java: not found, skipping")
        return
    text = HTML_INJECTOR.read_text(encoding="utf-8")
    if "setLlmGateway" in text:
        print("AppHtmlInjector.java: already patched")
        return
    if INJECTOR_ANCHOR not in text:
        print("AppHtmlInjector.java: anchor not found, skipping")
        return
    text = text.replace(INJECTOR_ANCHOR, INJECTOR_REPL, 1)
    HTML_INJECTOR.write_text(text, encoding="utf-8")
    print("AppHtmlInjector.java: exposed window.Android.setLlmGateway")


def main() -> None:
    if not PATCH_JS.is_file():
        sys.exit(f"missing {PATCH_JS}")
    patch_manifest()
    patch_index()
    patch_core_env()
    patch_android_bridge()
    patch_html_injector()
    print("custom_models native gateway patch ready.")


if __name__ == "__main__":
    main()
