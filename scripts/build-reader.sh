#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p data build
app=build/QuotaReader.app
mkdir -p "$app/Contents/MacOS"
cp reader/Info.plist "$app/Contents/"
swiftc reader/main.swift -o "$app/Contents/MacOS/QuotaReader"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
"$app/Contents/MacOS/QuotaReader" --test
echo '运行 open build/QuotaReader.app 启动，保留 App 在 build 目录内。'
