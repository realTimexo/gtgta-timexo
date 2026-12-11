#!/usr/bin/env python3
"""Assemble the static site for Manus Webdev publication."""
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "dist"

if OUTPUT.exists():
    shutil.rmtree(OUTPUT)
OUTPUT.mkdir(parents=True)

for source in ROOT.iterdir():
    if source.is_file() and source.suffix in {".html", ".css", ".js", ".json", ".webmanifest"}:
        shutil.copy2(source, OUTPUT / source.name)

favicon = ROOT / "favicon.ico"
if favicon.is_file():
    shutil.copy2(favicon, OUTPUT / favicon.name)

shutil.copytree(ROOT / "assets", OUTPUT / "assets")
print(f"Built static site: {OUTPUT}")
