#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
PROJECT_FILE="$PROJECT_ROOT/NavPlanner.xcodeproj"
PUBLIC_SIGNING_CONFIG="$PROJECT_ROOT/Config/CodeSigning.xcconfig"
RELEASE_DATABASE_SOURCE="$PROJECT_ROOT/database/e_dfd_PMDG_release.s3db"
SCHEME="NavPlanner"
CONFIGURATION="Release"
PRODUCT_NAME="SimNav Studio"
APP_DISPLAY_NAME="SimNav"
PRODUCT_SUBTITLE="Planning & Navigation for Flight Simulation"
ARTIFACT_BASENAME="SimNav-Studio"

VERSION="$(awk -F'= ' '/MARKETING_VERSION = / {gsub(/;/, "", $2); print $2; exit}' "$PROJECT_ROOT/NavPlanner.xcodeproj/project.pbxproj")"
BUILD_NUMBER="$(awk -F'= ' '/CURRENT_PROJECT_VERSION = / {gsub(/;/, "", $2); print $2; exit}' "$PROJECT_ROOT/NavPlanner.xcodeproj/project.pbxproj")"
BUNDLE_IDENTIFIER="$(awk -F' = ' '/^PRODUCT_BUNDLE_IDENTIFIER = / {print $2; exit}' "$PUBLIC_SIGNING_CONFIG")"
IPA_FILENAME="$ARTIFACT_BASENAME-$VERSION-unsigned.ipa"
MAC_APP_FILENAME="$ARTIFACT_BASENAME-$VERSION-catalyst-adhoc.app"
DMG_FILENAME="$ARTIFACT_BASENAME-$VERSION-catalyst-adhoc.dmg"
WEB_ZIP_FILENAME="$ARTIFACT_BASENAME-$VERSION-web.zip"
WEB_ROOT_DIRNAME="$ARTIFACT_BASENAME-$VERSION-web"

if [ -z "$BUNDLE_IDENTIFIER" ]; then
  echo "Public Bundle Identifier is missing from Config/CodeSigning.xcconfig." >&2
  exit 2
fi

if [ ! -f "$RELEASE_DATABASE_SOURCE" ]; then
  echo "Release database is missing: $RELEASE_DATABASE_SOURCE" >&2
  echo "Place the latest e_dfd_PMDG_release.s3db in the Git-ignored database/ directory." >&2
  exit 2
fi

DATABASE_QUICK_CHECK="$(sqlite3 -readonly "$RELEASE_DATABASE_SOURCE" 'PRAGMA quick_check;')"
if [ "$DATABASE_QUICK_CHECK" != "ok" ]; then
  echo "Release database failed SQLite PRAGMA quick_check: $DATABASE_QUICK_CHECK" >&2
  exit 2
fi

REQUIRED_DATABASE_TABLES=(
  tbl_header
  tbl_airports
  tbl_runways
  tbl_airport_communication
  tbl_enroute_waypoints
  tbl_terminal_waypoints
  tbl_vhfnavaids
  tbl_enroute_ndbnavaids
  tbl_terminal_ndbnavaids
  tbl_enroute_airways
  tbl_sids
  tbl_stars
  tbl_iaps
  tbl_localizers_glideslopes
)
for table_name in "${REQUIRED_DATABASE_TABLES[@]}"; do
  if [ "$(sqlite3 -readonly "$RELEASE_DATABASE_SOURCE" "select count(*) from sqlite_master where type = 'table' and name = '$table_name';")" != "1" ]; then
    echo "Release database is missing required table: $table_name" >&2
    exit 2
  fi
done

DATABASE_SHA="$(shasum -a 256 "$RELEASE_DATABASE_SOURCE" | awk '{print $1}')"
DATABASE_SIZE="$(stat -f '%z' "$RELEASE_DATABASE_SOURCE")"
DATABASE_AIRAC="$(sqlite3 -readonly "$RELEASE_DATABASE_SOURCE" 'select current_airac from tbl_header limit 1;')"
DATABASE_REVISION="$(sqlite3 -readonly "$RELEASE_DATABASE_SOURCE" 'select revision from tbl_header limit 1;')"
if [ -z "$DATABASE_AIRAC" ]; then
  echo "Release database tbl_header.current_airac is empty." >&2
  exit 2
fi
if [ -z "$DATABASE_REVISION" ]; then
  echo "Release database tbl_header.revision is empty." >&2
  exit 2
fi

if [ "$#" -gt 1 ]; then
  echo "usage: $0 [/path/to/project/releases/release-$VERSION]" >&2
  exit 2
fi

RELEASES_ROOT="$PROJECT_ROOT/releases"
FINAL_OUTPUT_DIR="${1:-$RELEASES_ROOT/release-$VERSION}"

case "$FINAL_OUTPUT_DIR" in
  "$RELEASES_ROOT"/release-*) ;;
  *) echo "Refusing output path outside project releases/: $FINAL_OUTPUT_DIR" >&2; exit 2 ;;
esac
if [ "$(dirname "$FINAL_OUTPUT_DIR")" != "$RELEASES_ROOT" ]; then
  echo "Release output must be an immediate child of project releases/." >&2
  exit 2
fi
if [ "$(basename "$FINAL_OUTPUT_DIR")" != "release-$VERSION" ]; then
  echo "Release output must be named release-$VERSION." >&2
  exit 2
fi

mkdir -p "$RELEASES_ROOT"
REPLACE_EXISTING_RELEASE=0
if [ -e "$FINAL_OUTPUT_DIR" ] || [ -L "$FINAL_OUTPUT_DIR" ]; then
  if [ ! -d "$FINAL_OUTPUT_DIR" ] || [ -L "$FINAL_OUTPUT_DIR" ]; then
    echo "Existing same-version output is not a real directory; refusing replacement." >&2
    echo "OUTPUT_DIR=$FINAL_OUTPUT_DIR" >&2
    exit 2
  fi
  REPLACE_EXISTING_RELEASE=1
  echo "Same-version release exists and will remain untouched until the replacement passes all audits:"
  echo "$FINAL_OUTPUT_DIR"
fi
INVALID_RELEASE_ENTRY="$(
  find "$RELEASES_ROOT" -mindepth 1 -maxdepth 1 \
    ! \( -type f -name '.DS_Store' \) \
    \( ! -type d -o ! -name 'release-*' \) -print -quit
)"
if [ -n "$INVALID_RELEASE_ENTRY" ]; then
  if [[ "${INVALID_RELEASE_ENTRY##*/}" == .navplanner-build-* ]]; then
    echo "Active or interrupted release build: $INVALID_RELEASE_ENTRY" >&2
    echo "Check whether the build is still running. Preserve its files and inspect any incomplete output before retrying." >&2
    exit 2
  fi
  echo "releases/ may contain only preserved release-<version>/ directories: $INVALID_RELEASE_ENTRY" >&2
  exit 2
fi

WORK_DIR="$(mktemp -d "$RELEASES_ROOT/.navplanner-build-$VERSION.XXXXXX")"
OUTPUT_DIR="$WORK_DIR/release-$VERSION"
cleanup() {
  local result=$?
  rm -rf -- "$WORK_DIR"
  trap - EXIT
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

# Both Xcode targets and the Web packager read this immutable build input.
# Never swap the developer's current database, including on signals or failure.
STAGED_DATABASE_DIR="$WORK_DIR/Database"
mkdir "$STAGED_DATABASE_DIR"
/usr/bin/ditto "$RELEASE_DATABASE_SOURCE" "$STAGED_DATABASE_DIR/navdata.sqlite"
RELEASE_DATABASE_SOURCE="$STAGED_DATABASE_DIR/navdata.sqlite"
if [ "$(shasum -a 256 "$RELEASE_DATABASE_SOURCE" | awk '{print $1}')" != "$DATABASE_SHA" ]; then
  echo "Release database changed during staging." >&2
  exit 2
fi

TASK_DEVELOPER_DIR="${DEVELOPER_DIR:-}"
if [ -z "$TASK_DEVELOPER_DIR" ]; then
  if [ -d /Applications/Xcode-beta.app/Contents/Developer ]; then
    TASK_DEVELOPER_DIR=/Applications/Xcode-beta.app/Contents/Developer
  elif [ -d /Applications/Xcode.app/Contents/Developer ]; then
    TASK_DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
  else
    echo "A complete Xcode installation is required." >&2
    exit 2
  fi
fi
export DEVELOPER_DIR="$TASK_DEVELOPER_DIR"

mkdir -p "$OUTPUT_DIR/ios" "$OUTPUT_DIR/macos" "$OUTPUT_DIR/metadata" "$OUTPUT_DIR/web-bundle"
mkdir -p "$WORK_DIR/logs" "$WORK_DIR/ios-stage/Payload" "$WORK_DIR/dmg-stage"

IOS_DERIVED="$WORK_DIR/DerivedData-iOS"
MAC_DERIVED="$WORK_DIR/DerivedData-Catalyst"

xcodebuild -project "$PROJECT_FILE" NAVPLANNER_DATABASE_DIR="$STAGED_DATABASE_DIR" -scheme "$SCHEME" -configuration "$CONFIGURATION" -destination 'generic/platform=iOS' -derivedDataPath "$IOS_DERIVED" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM= clean build >"$WORK_DIR/logs/ios-unsigned-release-build.txt" 2>&1
IOS_WARNING_COUNT="$(awk 'BEGIN { IGNORECASE=1 } /warning:/ { count++ } END { print count + 0 }' "$WORK_DIR/logs/ios-unsigned-release-build.txt")"
IOS_ERROR_COUNT="$(awk 'BEGIN { IGNORECASE=1 } /error:/ { count++ } END { print count + 0 }' "$WORK_DIR/logs/ios-unsigned-release-build.txt")"

IOS_APP="$IOS_DERIVED/Build/Products/Release-iphoneos/NavPlanner.app"
if [ ! -d "$IOS_APP" ]; then
  echo "Unsigned iOS app not found: $IOS_APP" >&2
  exit 3
fi
if [ ! -d "$IOS_APP/PlugIns/FlightLog.appex" ] || \
   [ -n "$(find "$IOS_APP" \( -name embedded.mobileprovision -o -name _CodeSignature \) -print -quit)" ]; then
  echo "Expected an unsigned iOS app and FlightLog extension without provisioning material." >&2
  exit 3
fi
for bundle in "$IOS_APP" "$IOS_APP"/PlugIns/*.appex; do
  executable="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$bundle/Info.plist")"
  if [ -z "$executable" ] || [[ "$executable" == */* ]] || [ ! -f "$bundle/$executable" ] || [ -L "$bundle/$executable" ]; then
    echo "Missing or invalid iOS executable in $(basename "$bundle")." >&2
    exit 3
  fi
  xcrun strip -S -x "$bundle/$executable"
done

/usr/bin/ditto "$IOS_APP" "$WORK_DIR/ios-stage/Payload/$APP_DISPLAY_NAME.app"
find "$WORK_DIR/ios-stage" -name '.DS_Store' -delete
xattr -cr "$WORK_DIR/ios-stage/Payload/$APP_DISPLAY_NAME.app"
(
  cd "$WORK_DIR/ios-stage"
  COPYFILE_DISABLE=1 /usr/bin/zip -qry -X "$OUTPUT_DIR/ios/$IPA_FILENAME" Payload -x '*.DS_Store' '*/.DS_Store'
)

xcodebuild -project "$PROJECT_FILE" NAVPLANNER_DATABASE_DIR="$STAGED_DATABASE_DIR" -scheme "$SCHEME" -configuration "$CONFIGURATION" -destination 'generic/platform=macOS,variant=Mac Catalyst' -derivedDataPath "$MAC_DERIVED" ARCHS='arm64 x86_64' ONLY_ACTIVE_ARCH=NO CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= DEVELOPMENT_TEAM= clean build >"$WORK_DIR/logs/macos-unsigned-release-build.txt" 2>&1
MAC_WARNING_COUNT="$(awk 'BEGIN { IGNORECASE=1 } /warning:/ { count++ } END { print count + 0 }' "$WORK_DIR/logs/macos-unsigned-release-build.txt")"
MAC_ERROR_COUNT="$(awk 'BEGIN { IGNORECASE=1 } /error:/ { count++ } END { print count + 0 }' "$WORK_DIR/logs/macos-unsigned-release-build.txt")"

MAC_BUILD_APP="$MAC_DERIVED/Build/Products/Release-maccatalyst/NavPlanner.app"
MAC_PUBLIC_APP="$OUTPUT_DIR/macos/$MAC_APP_FILENAME"
if [ ! -d "$MAC_BUILD_APP" ]; then
  echo "Unsigned Catalyst app not found: $MAC_BUILD_APP" >&2
  exit 3
fi
MAC_BUILD_EXECUTABLE="$MAC_BUILD_APP/Contents/MacOS/$(
  /usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$MAC_BUILD_APP/Contents/Info.plist"
)"
xcrun strip -S -x "$MAC_BUILD_EXECUTABLE"

/usr/bin/ditto "$MAC_BUILD_APP" "$MAC_PUBLIC_APP"
find "$MAC_PUBLIC_APP" -name '.DS_Store' -delete
xattr -cr "$MAC_PUBLIC_APP"
codesign --force --deep --sign - --timestamp=none "$MAC_PUBLIC_APP"
codesign --verify --deep --strict "$MAC_PUBLIC_APP"

assert_resource_parity() {
  local source_path="$1"
  local ios_path="$2"
  local mac_path="$3"

  if [ -e "$source_path" ]; then
    if [ ! -e "$ios_path" ] || [ ! -e "$mac_path" ]; then
      echo "Expected bundled resource is missing: $source_path" >&2
      exit 3
    fi
    diff -qr -x '.DS_Store' "$source_path" "$ios_path" >/dev/null
    diff -qr -x '.DS_Store' "$source_path" "$mac_path" >/dev/null
  elif [ -e "$ios_path" ] || [ -e "$mac_path" ]; then
    echo "Built bundle contains a resource absent from the source tree: $source_path" >&2
    exit 3
  fi
}

assert_resource_parity \
  "$PROJECT_ROOT/NavPlanner/Resources/Web" \
  "$IOS_APP/Web" \
  "$MAC_PUBLIC_APP/Contents/Resources/Web"
assert_resource_parity \
  "$STAGED_DATABASE_DIR" \
  "$IOS_APP/Database" \
  "$MAC_PUBLIC_APP/Contents/Resources/Database"
assert_resource_parity \
  "$PROJECT_ROOT/NavPlanner/Support/PrivacyInfo.xcprivacy" \
  "$IOS_APP/PrivacyInfo.xcprivacy" \
  "$MAC_PUBLIC_APP/Contents/Resources/PrivacyInfo.xcprivacy"

for bundled_database in \
  "$IOS_APP/Database/navdata.sqlite" \
  "$MAC_PUBLIC_APP/Contents/Resources/Database/navdata.sqlite"; do
  if [ ! -f "$bundled_database" ]; then
    echo "Release build is missing the default navigation database: $bundled_database" >&2
    exit 3
  fi
  if [ "$(shasum -a 256 "$bundled_database" | awk '{print $1}')" != "$DATABASE_SHA" ]; then
    echo "Bundled navigation database does not match database/e_dfd_PMDG_release.s3db." >&2
    exit 3
  fi
done

/usr/bin/ditto "$MAC_PUBLIC_APP" "$WORK_DIR/dmg-stage/$(basename "$MAC_PUBLIC_APP")"
find "$WORK_DIR/dmg-stage" -name '.DS_Store' -delete
ln -s /Applications "$WORK_DIR/dmg-stage/Applications"

DMG_PATH="$OUTPUT_DIR/macos/$DMG_FILENAME"
diskutil image create from \
  --format UDZO \
  --volumeName "$PRODUCT_NAME $VERSION" \
  "$WORK_DIR/dmg-stage" \
  "$DMG_PATH" >"$WORK_DIR/logs/dmg-create.txt" 2>&1

WEB_PACKAGE_DIR="$WORK_DIR/web-package"
WEB_PACKAGE_ARGS=(
  --output "$WEB_PACKAGE_DIR"
  --build-macos-native
  --database "$RELEASE_DATABASE_SOURCE"
)
if [ -n "${SIMNAV_WINDOWS_NATIVE_BUNDLE:-}" ]; then
  WEB_PACKAGE_ARGS+=(--windows-native "$SIMNAV_WINDOWS_NATIVE_BUNDLE")
fi
"$PROJECT_ROOT/Tools/LocalWeb/package_web_release.sh" "${WEB_PACKAGE_ARGS[@]}"
"$PROJECT_ROOT/Tools/LocalWeb/audit_web_release.sh" "$WEB_PACKAGE_DIR" \
  --expected-database "$RELEASE_DATABASE_SOURCE" --docker-smoke
WEB_ZIP_PATH="$OUTPUT_DIR/web-bundle/$WEB_ZIP_FILENAME"
mkdir -p "$WORK_DIR/web-zip-stage/$WEB_ROOT_DIRNAME"
/usr/bin/ditto "$WEB_PACKAGE_DIR" "$WORK_DIR/web-zip-stage/$WEB_ROOT_DIRNAME"
find "$WORK_DIR/web-zip-stage" -name '.DS_Store' -delete
(
  cd "$WORK_DIR/web-zip-stage"
  COPYFILE_DISABLE=1 /usr/bin/zip -qry -X "$WEB_ZIP_PATH" "$WEB_ROOT_DIRNAME" -x '*.DS_Store' '*/.DS_Store'
)
if unzip -Z1 "$WEB_ZIP_PATH" | grep -E '(^|/)(\.DS_Store|__MACOSX)(/|$)' >/dev/null; then
  echo "Web release ZIP contains Finder metadata: $WEB_ZIP_PATH" >&2
  exit 3
fi
if [ "$(unzip -Z1 "$WEB_ZIP_PATH" | awk -F/ 'NF {print $1}' | sort -u)" != "$WEB_ROOT_DIRNAME" ]; then
  echo "Web release ZIP must contain only $WEB_ROOT_DIRNAME/ at its root." >&2
  exit 3
fi

IPA_PATH="$OUTPUT_DIR/ios/$IPA_FILENAME"
APP_TREE_SHA="$(
  cd "$MAC_PUBLIC_APP"
  find . -type f -print0 | sort -z | xargs -0 shasum -a 256 | shasum -a 256 | awk '{print $1}'
)"
IPA_SHA="$(shasum -a 256 "$IPA_PATH" | awk '{print $1}')"
DMG_SHA="$(shasum -a 256 "$DMG_PATH" | awk '{print $1}')"
IPA_SIZE="$(stat -f '%z' "$IPA_PATH")"
APP_SIZE="$(find "$MAC_PUBLIC_APP" -type f -print0 | xargs -0 stat -f '%z' | awk '{sum += $1} END {print sum + 0}')"
DMG_SIZE="$(stat -f '%z' "$DMG_PATH")"
WEB_TREE_SHA="$(
  cd "$WEB_PACKAGE_DIR"
  find . -type f -print0 | sort -z | xargs -0 shasum -a 256 | shasum -a 256 | awk '{print $1}'
)"
WEB_SIZE="$(find "$WEB_PACKAGE_DIR" -type f -print0 | xargs -0 stat -f '%z' | awk '{sum += $1} END {print sum + 0}')"
WEB_ZIP_SHA="$(shasum -a 256 "$WEB_ZIP_PATH" | awk '{print $1}')"
WEB_ZIP_SIZE="$(stat -f '%z' "$WEB_ZIP_PATH")"
WEB_WINDOWS_NATIVE="$(python3 -c 'import json,sys; print(str(json.load(open(sys.argv[1]))["native_bundles"]["windows_x86_64"]))' "$WEB_PACKAGE_DIR/web-manifest.json")"
SOURCE_HEAD="$(git -C "$PROJECT_ROOT" rev-parse HEAD)"
SOURCE_BRANCH="$(git -C "$PROJECT_ROOT" branch --show-current)"
SOURCE_DIRTY=False
if [ -n "$(git -C "$PROJECT_ROOT" status --short)" ]; then
  SOURCE_DIRTY=True
fi
XCODE_VERSION="$(xcodebuild -version | awk 'NR == 1 {print $2}')"
XCODE_BUILD="$(xcodebuild -version | awk 'NR == 2 {print $3}')"
IOS_SDK_VERSION="$(xcrun --sdk iphoneos --show-sdk-version)"
IOS_SDK_BUILD="$(xcrun --sdk iphoneos --show-sdk-build-version)"
MACOS_SDK_VERSION="$(xcrun --sdk macosx --show-sdk-version)"
MACOS_SDK_BUILD="$(xcrun --sdk macosx --show-sdk-build-version)"
SWIFT_VERSION="$(xcrun swiftc --version 2>&1 | tr '\n' ' ' | sed 's/[[:space:]]*$//')"
HOST_MACOS_VERSION="$(sw_vers -productVersion)"
GENERATED_AT="$(date '+%Y-%m-%dT%H:%M:%S%z')"

python3 - \
  "$OUTPUT_DIR/metadata/build-manifest.json" \
  "$OUTPUT_DIR/PUBLIC_RELEASE_NOTES.md" \
  "$DATABASE_AIRAC" "$DATABASE_REVISION" "$DATABASE_SIZE" "$DATABASE_SHA" \
  "$SOURCE_DIRTY" "$PRODUCT_NAME" "$APP_DISPLAY_NAME" "$PRODUCT_SUBTITLE" \
  "$VERSION" "$BUILD_NUMBER" "$BUNDLE_IDENTIFIER" "$GENERATED_AT" \
  "$SOURCE_BRANCH" "$SOURCE_HEAD" \
  "$XCODE_VERSION" "$XCODE_BUILD" \
  "$IOS_SDK_VERSION" "$IOS_SDK_BUILD" "$MACOS_SDK_VERSION" "$MACOS_SDK_BUILD" \
  "$SWIFT_VERSION" "$HOST_MACOS_VERSION" \
  "$SCHEME" "$CONFIGURATION" \
  "$IOS_WARNING_COUNT" "$IOS_ERROR_COUNT" "$MAC_WARNING_COUNT" "$MAC_ERROR_COUNT" \
  "$IPA_FILENAME" "$IPA_SIZE" "$IPA_SHA" \
  "$MAC_APP_FILENAME" "$APP_SIZE" "$APP_TREE_SHA" \
  "$DMG_FILENAME" "$DMG_SIZE" "$DMG_SHA" \
  "$WEB_ZIP_FILENAME" "$WEB_ROOT_DIRNAME" "$WEB_ZIP_SIZE" "$WEB_ZIP_SHA" \
  "$WEB_SIZE" "$WEB_TREE_SHA" "$WEB_WINDOWS_NATIVE" <<'PY'
import json
import sys

(
    manifest_path,
    notes_path,
    database_airac,
    database_revision,
    database_size_raw,
    database_sha,
    source_dirty_raw,
    product_name,
    app_display_name,
    product_subtitle,
    version,
    build_number,
    bundle_identifier,
    generated_at,
    source_branch,
    source_head,
    xcode_version,
    xcode_build,
    ios_sdk_version,
    ios_sdk_build,
    macos_sdk_version,
    macos_sdk_build,
    swift_version,
    host_macos_version,
    scheme,
    configuration,
    ios_warning_count,
    ios_error_count,
    mac_warning_count,
    mac_error_count,
    ipa_filename,
    ipa_size,
    ipa_sha,
    mac_app_filename,
    app_size,
    app_tree_sha,
    dmg_filename,
    dmg_size,
    dmg_sha,
    web_zip_filename,
    web_root_dirname,
    web_zip_size,
    web_zip_sha,
    web_size,
    web_tree_sha,
    web_windows_native,
) = sys.argv[1:]

database_size = int(database_size_raw)
source_dirty = source_dirty_raw == "True"

manifest = {
    "schema_version": 6,
    "release": {
        "name": product_name,
        "display_name": app_display_name,
        "subtitle": product_subtitle,
        "marketing_version": version,
        "build_number": build_number,
        "bundle_identifier": bundle_identifier,
        "generated_at": generated_at,
        "classification": "public-safe local release candidate",
    },
    "source": {
        "branch": source_branch,
        "head": source_head,
        "working_tree_dirty": source_dirty,
    },
    "toolchain": {
        "xcode_version": xcode_version,
        "xcode_build": xcode_build,
        "iphoneos_sdk_version": ios_sdk_version,
        "iphoneos_sdk_build": ios_sdk_build,
        "macosx_sdk_version": macos_sdk_version,
        "macosx_sdk_build": macos_sdk_build,
        "swift": swift_version,
        "host_macos_version": host_macos_version,
    },
    "build": {
        "scheme": scheme,
        "configuration": configuration,
        "ios_destination": "generic/platform=iOS",
        "mac_destination": "generic/platform=macOS,variant=Mac Catalyst",
        "code_signing_allowed_during_build": False,
        "ios_warning_count": int(ios_warning_count),
        "ios_error_count": int(ios_error_count),
        "mac_warning_count": int(mac_warning_count),
        "mac_error_count": int(mac_error_count),
    },
    "bundled_database": {
        "source": "database/e_dfd_PMDG_release.s3db",
        "bundle_paths": {
            "ios": "Database/navdata.sqlite",
            "macos": "Database/navdata.sqlite",
            "web": "app/NavPlanner/Resources/Database/navdata.sqlite",
        },
        "role": "example navigation database bundled identically with all three release platforms",
        "current_airac": database_airac,
        "revision": database_revision,
        "size_bytes": database_size,
        "sha256": database_sha,
        "sqlite_quick_check": "passed",
    },
    "artifacts": [
        {
            "path": f"ios/{ipa_filename}",
            "type": "unsigned iOS/iPadOS sideload IPA",
            "platform": "iphoneos",
            "architectures": ["arm64"],
            "targeted_device_family": [1, 2],
            "size_bytes": int(ipa_size),
            "sha256": ipa_sha,
            "signing_identity_type": "none",
            "signing": "unsigned; no developer certificate and no provisioning profile",
            "export_method": "manual unsigned Payload packaging from a Release iphoneos device build; not xcodebuild -exportArchive",
            "installation": "Must be re-signed by AltStore, SideStore, Sideloadly or another trusted signing workflow using the installer's own account.",
        },
        {
            "path": f"macos/{mac_app_filename}",
            "type": "Mac Catalyst application",
            "platform": "Mac Catalyst",
            "architectures": ["arm64", "x86_64"],
            "size_bytes": int(app_size),
            "sha256": app_tree_sha,
            "sha256_scope": "sha256-of-sorted-relative-file-sha256-list",
            "signing_identity_type": "ad-hoc",
            "signing": "ad-hoc; no certificate authority and no TeamIdentifier",
            "export_method": "unsigned Release Catalyst build copied to the public release candidate and ad-hoc signed with codesign --sign -",
            "installation": "Local testing only; not Developer ID signed and not notarized.",
        },
        {
            "path": f"macos/{dmg_filename}",
            "type": "Mac disk image",
            "platform": "macOS",
            "architectures": ["arm64", "x86_64"],
            "size_bytes": int(dmg_size),
            "sha256": dmg_sha,
            "signing_identity_type": "none; contained app is ad-hoc",
            "signing": "contains only the ad-hoc Catalyst app",
            "export_method": "diskutil image create from --format UDZO",
            "installation": "Gatekeeper public-distribution trust is not provided; Developer ID signing and notarization would require a separate private CI workflow.",
        },
        {
            "path": f"web-bundle/{web_zip_filename}",
            "type": "Local Web deployment ZIP",
            "platform": "Web",
            "host_operating_systems": ["macOS", "Windows", "Linux"],
            "architectures": ["arm64", "x86_64"],
            "package_format": "zip",
            "archive_root": f"{web_root_dirname}/",
            "size_bytes": int(web_zip_size),
            "sha256": web_zip_sha,
            "sha256_scope": "sha256-of-zip-file",
            "unpacked_size_bytes": int(web_size),
            "unpacked_tree_sha256": web_tree_sha,
            "ui_source": "NavPlanner/Resources/Web",
            "swift_core_source": "NavPlanner/Core",
            "database_included": True,
            "database_sha256": database_sha,
            "database_path": "app/NavPlanner/Resources/Database/navdata.sqlite",
            "macos_native_server": True,
            "windows_native_server": web_windows_native == "True",
            "linux_server": "native Swift executable built inside the pinned Docker image",
            "http_transports": {
                "macos": "hummingbird-2.22.0",
                "linux": "hummingbird-2.22.0",
                "windows": "swift-nio-2.101.3",
            },
            "installation": "Use the one-click launcher for the host OS; all published ports bind to 127.0.0.1.",
        },
    ],
    "identity_and_secret_audit": {
        "developer_certificate_embedded": False,
        "provisioning_profile_embedded": False,
        "team_identifier_embedded": False,
        "account_email_embedded": False,
        "private_key_or_api_key_embedded": False,
        "developer_home_path_embedded": False,
        "raw_build_logs_in_release": False,
        "xcarchive_in_release": False,
    },
    "validation": {
        "ipa_unzip_and_unsigned_structure": "passed",
        "built_info_version_build_bundle_id_device_family_and_branding": "passed",
        "binary_platform_and_architecture": "passed",
        "mac_codesign_deep_strict": "passed",
        "bundle_web_database_privacyinfo_parity": "passed",
        "release_database_source_hash_and_bundle_hash": "passed",
        "dmg_verify_mount_and_same_app_parity": "passed by the mandatory post-package audit",
        "sha256sums": "passed by the mandatory post-package audit",
        "web_single_source_transport_and_container_smoke": "passed",
        "standalone_launch_and_runtime_workflow": "manual validation required; recorded outside this reproducible packaging script",
    },
    "publishable_github_assets": [
        f"ios/{ipa_filename}",
        f"macos/{dmg_filename}",
        f"web-bundle/{web_zip_filename}",
        "SHA256SUMS.txt",
        "PUBLIC_RELEASE_NOTES.md",
    ],
    "publication_preconditions": [
        (
            "Source changes must correspond to a reviewed commit or tag; this candidate was built from a dirty working tree."
            if source_dirty
            else "Source changes correspond to the clean commit recorded in source.head."
        ),
        "Written redistribution permission required by the bundled Navigraph/Jeppesen example database notice must be confirmed separately.",
        "Publishing or creating a GitHub Release requires explicit user authorization.",
    ],
}

with open(manifest_path, "w", encoding="utf-8") as handle:
    json.dump(manifest, handle, ensure_ascii=False, indent=2)
    handle.write("\n")

windows_zh = "已内置 x86_64 原生服务和运行库。" if web_windows_native == "True" else "此包使用 Docker Desktop 运行 Windows 版服务，请先启动 Docker Desktop。"
windows_en = "The native x86_64 server and runtime DLLs are included." if web_windows_native == "True" else "This package uses Docker Desktop on Windows. Start Docker Desktop first."

notes = f"""## {product_name} v{version} · Build {build_number}

**仅供模拟飞行使用 · For flight simulation only**

### 中文

在计划页输入起降机场，留空航路即可自动规划。想试试新版地图，可以从 `LGAV` 飞往 `EDDM`，在到达机场选择 `RW08R`，点击 STAR 标题查看进场程序。

#### 从 v0.1.2 升级后有哪些变化？

- **地图与标注**：首次启动默认使用航空矢量图 Aero。已有图源和离线模式保持不变。地图工具栏和设置页可同步调节五档叠加层密度（−2 至 +2，默认 0）。支持连续缩放、原生暗色矢量样式和 ±50 NM 航路走廊离线包。
- **航路与程序**：长航段中点移出屏幕后，编号仍可沿可见部分排布。修复同名航点的错误航路关联、部分跨洋航路断开和快速切换机场后的视口偏移。支持方向箭头、可视化航路点编辑、自定义坐标、绕飞、备降与 ETOPS。
- **计算和跟飞**：查看飞行剖面、最低起飞油量、成本指数和阶梯高度，结合 METAR / TAF 及跑道风分量进行模拟。支持离线演示飞行、X-Plane 数据、回环遥测和三分钟预测向量。
- **导入与复盘**：支持 SimBrief OFP 导入，以及 `.pln`、`.fms`、`.rte`、`.gpx`、`.geojson`、`.simnav` 交换。FR24 未起飞航班的虚线仅为本地预览，不是实际航迹或申报航路；机场缺失时不再借用原计划的机场。
- **跨设备体验**：更新图标、分段调节按钮、手机抽屉和 iPad 横竖屏布局。Apple 应用与 Local Web 共用同一套界面和规划内核。仓库中的 `docs/index.html` 可离线打开中英文技术手册。

#### 下载与安装

| 平台 | 下载文件与使用方法 |
| --- | --- |
| iPhone / iPad | `{ipa_filename}` · 未签名的 arm64 侧载包。请通过 AltStore、SideStore、Sideloadly 等工具使用自己的 Apple 账号重新签名。 |
| Mac | `{dmg_filename}` · 打开磁盘映像，将应用拖入“应用程序”。同时支持 Apple Silicon 和 Intel，仅作 ad-hoc 签名，未经 Developer ID 签名或公证。 |
| Local Web | `{web_zip_filename}` · 解压后运行 `run-macos.command`、`run-windows.ps1` 或 `run-linux.sh`。Windows：{windows_zh}Linux 需要 Docker 和 Compose v2。默认地址为 `http://127.0.0.1:8010`。 |

三个下载包均内置 AIRAC **{database_airac} / {database_revision}** 示例库。GitHub 自动生成的 Source code 压缩包不含数据库。请使用 `SHA256SUMS.txt` 中对应文件名的校验值核对下载。在线底图、气象、FR24 和 SimBrief 依赖外部服务；首次加载在线矢量图失败时将临时回退到栅格图。

---

### English

Enter a departure and destination in Plan and leave the route blank to start. For a quick tour, plan `LGAV` to `EDDM`, select runway `RW08R` at the destination, then tap the STAR heading to compare arrivals.

#### Changes since v0.1.2

- **Maps and labels:** Aero is the default vector map on first launch. Upgrades keep your selected source and offline mode. Adjust overlay density in the map toolbar or Settings (−2 to +2, default 0). Use continuous zoom, native dark vector styles and offline corridors extending 50 NM either side of the route.
- **Routing and procedures:** Long airway legs can keep a badge on the visible section even when the midpoint is offscreen. Fixes cover distant namesakes, broken oceanic segments and route framing after airport changes. Edit fixes visually, enter coordinates, avoid fixes, inspect airway directions or plan alternates and ETOPS.
- **Calculation and moving map:** Review the flight profile, minimum fuel, cost index, step altitudes, METAR / TAF and runway winds. Follow an offline demo, X-Plane data or loopback telemetry with a three-minute prediction vector.
- **Exchange and replay:** Import a SimBrief OFP or exchange `.pln`, `.fms`, `.rte`, `.gpx`, `.geojson` and `.simnav` files. A dashed line for a scheduled FR24 flight is a local preview, not a flown or filed route. Missing endpoints are no longer borrowed from your plan.
- **Across devices:** New app icons, matching segmented controls, a compact phone sheet and adaptive iPad layouts. The Apple apps and Local Web share one UI and planner. Open `docs/index.html` from the repository for the offline English/Chinese manual.

#### Downloads and installation

| Platform | File and instructions |
| --- | --- |
| iPhone / iPad | `{ipa_filename}` · Unsigned arm64 sideload package. Re-sign with your own Apple account using AltStore, SideStore, Sideloadly or a similar tool. |
| Mac | `{dmg_filename}` · Open the disk image and drag the app to Applications. Universal Apple Silicon / Intel; ad-hoc signed, not Developer ID signed or notarized. |
| Local Web | `{web_zip_filename}` · Extract and run `run-macos.command`, `run-windows.ps1` or `run-linux.sh`. Windows: {windows_en} Linux requires Docker and Compose v2. Default address: `http://127.0.0.1:8010`. |

All three downloads include the same AIRAC **{database_airac} / {database_revision}** sample database. GitHub's automatic source archives do not include it. Match the downloaded filename to its digest in `SHA256SUMS.txt`. Online maps, weather, FR24 and SimBrief depend on external services. If the online vector map cannot load, the app temporarily falls back to raster tiles.

**Database SHA-256 / 导航数据库校验值**: `{database_sha}`
"""
with open(notes_path, "w", encoding="utf-8") as handle:
    handle.write(notes)
PY

(
  cd "$OUTPUT_DIR"
  {
    printf '%s  %s\n' "$IPA_SHA" "ios/$IPA_FILENAME"
    printf '%s  %s\n' "$DMG_SHA" "macos/$DMG_FILENAME"
    printf '%s  %s\n' "$WEB_ZIP_SHA" "web-bundle/$WEB_ZIP_FILENAME"
  } >SHA256SUMS.txt
)

"$SCRIPT_DIR/audit_public_release.sh" "$OUTPUT_DIR"

# A new version uses RENAME_EXCL. An explicitly allowed same-version rebuild uses RENAME_SWAP so the
# old candidate stays intact until the replacement has passed every audit, then swaps atomically and
# is removed only as this build's private staging content.
python3 - "$OUTPUT_DIR" "$FINAL_OUTPUT_DIR" "$REPLACE_EXISTING_RELEASE" <<'PY'
import ctypes
import errno
import os
import sys

source = os.fsencode(sys.argv[1])
destination = os.fsencode(sys.argv[2])
libc = ctypes.CDLL(None, use_errno=True)
rename_atomic = libc.renamex_np
rename_atomic.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
rename_atomic.restype = ctypes.c_int

RENAME_SWAP = 0x00000002
RENAME_EXCL = 0x00000004
replace_existing = sys.argv[3] == "1"
if replace_existing and (not os.path.isdir(destination) or os.path.islink(destination)):
    print(
        f"Same-version release changed during the build; refusing replacement: {sys.argv[2]}",
        file=sys.stderr,
    )
    sys.exit(2)

flags = RENAME_SWAP if replace_existing else RENAME_EXCL
if rename_atomic(source, destination, flags) != 0:
    error_number = ctypes.get_errno()
    if not replace_existing and error_number in (errno.EEXIST, errno.ENOTEMPTY):
        print(
            f"A release with this new version appeared during the build and was left unchanged: {sys.argv[2]}",
            file=sys.stderr,
        )
        sys.exit(2)
    if replace_existing and error_number in (errno.ENOENT, errno.ENOTDIR, errno.EINVAL):
        print(
            f"Same-version release changed during the build and was left untouched: {sys.argv[2]}",
            file=sys.stderr,
        )
        sys.exit(2)
    raise OSError(error_number, os.strerror(error_number), sys.argv[2])
PY

echo "Public-safe release candidate created or atomically replaced:"
echo "$FINAL_OUTPUT_DIR"
echo "Temporary build logs and intermediates were removed."
