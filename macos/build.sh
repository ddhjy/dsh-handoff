#!/bin/sh
set -eu

source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
stage=$(mktemp -d "${TMPDIR:-/tmp}/dsh-link-build.XXXXXX")
trap 'rm -rf "$stage"' EXIT
bundle="$stage/DSH Handoff.app"
xcrun swiftc -parse-as-library "$source_dir/DraftLink.swift" "$source_dir/../test/DraftLinkTests.swift" -o "$stage/link-tests"
"$stage/link-tests"
for arch in arm64 x86_64; do
  xcrun swiftc -parse-as-library -swift-version 5 -O -target "$arch-apple-macos13.0" \
    "$source_dir/DraftLink.swift" "$source_dir/main.swift" -o "$stage/$arch"
done
mkdir -p "$bundle/Contents/MacOS"
cp "$source_dir/Info.plist" "$bundle/Contents/Info.plist"
xcrun lipo -create "$stage/arm64" "$stage/x86_64" -output "$bundle/Contents/MacOS/DSHHandoff"
/usr/bin/codesign --force --sign - --timestamp=none "$bundle"
/usr/bin/codesign --verify --strict "$bundle"
# A synced source folder can attach Finder metadata. Sign in staging before copying the sealed files.
/usr/bin/ditto --norsrc --noextattr "$bundle" "$source_dir/DSH Handoff.app"
