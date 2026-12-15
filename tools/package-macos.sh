#!/bin/bash
# Run from the repository root on Apple Silicon after npm ci and npm test.
set -euo pipefail
test "$(uname -sm)" = "Darwin arm64"
version=$(node -p "require('./package.json').version")
mkdir -p target
out="$PWD/target/StarFolio-$version-macos-arm64.zip"
cargo build --manifest-path src-tauri/Cargo.toml --bin folio --no-default-features --locked --release
npm run tauri -- build --ci --bundles app
app=src-tauri/target/release/bundle/macos/StarFolio.app
test "$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")" = "$version"
install -m 755 src-tauri/target/release/folio "$app/Contents/MacOS/folio"
/usr/bin/codesign --force --sign - "$app/Contents/MacOS/folio"
/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --deep --strict --verbose=2 "$app"
/usr/bin/ditto -c -k --norsrc --keepParent "$app" "$out"
(cd target && shasum -a 256 "$(basename "$out")" | tee "$(basename "$out").sha256")
