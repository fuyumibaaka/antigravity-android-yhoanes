#!/usr/bin/env python3
"""Idempotently register web/src/patches/custom_models.js in Yhoanes/antigravity-android."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "web" / "src.manifest"
INDEX_HTML = ROOT / "web" / "index.html"
PATCH_JS = ROOT / "web" / "src" / "patches" / "custom_models.js"

BUNDLE_BLOCK = (
    "\n"
    "bundle iife patches/custom_models.js\n"
    "src/patches/custom_models.js\n"
)

SCRIPT_TAG = '    <script src="./generated/patches/custom_models.js"></script>\n'
ANCHOR = '    <script src="/main.js"></script>'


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
    if ANCHOR in text:
        text = text.replace(ANCHOR, SCRIPT_TAG + ANCHOR, 1)
    elif "</body>" in text:
        text = text.replace("</body>", SCRIPT_TAG + "  </body>", 1)
    else:
        sys.exit("index.html: anchor not found")
    INDEX_HTML.write_text(text, encoding="utf-8")
    print("index.html: injected script tag")


def main() -> None:
    if not PATCH_JS.is_file():
        sys.exit(f"missing {PATCH_JS}")
    patch_manifest()
    patch_index()
    print("custom_models patch ready.")


if __name__ == "__main__":
    main()
