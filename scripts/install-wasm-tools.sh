#!/usr/bin/env bash
set -euo pipefail

DEST=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dest)
      DEST="$2"
      shift 2
      ;;
    --dest=*)
      DEST="${1#--dest=}"
      shift
      ;;
    *)
      echo "unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [[ -z "$DEST" ]]; then
  echo "usage: $0 --dest DIR" >&2
  exit 2
fi

VERSION="${WASM_OPT_VERSION:-134.a}"
case "$(uname -m)" in
  x86_64 | amd64) ARCH="x86_64-linux" ;;
  aarch64 | arm64) ARCH="aarch64-linux" ;;
  *)
    echo "unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac

mkdir -p "$DEST"
URL="https://github.com/WebAssembly/binaryen/releases/download/version_${VERSION}/binaryen-version_${VERSION}-${ARCH}.tar.gz"
curl --fail --location --retry 3 --silent --show-error \
  --output "$DEST/binaryen.tar.gz" "$URL"
tar -xzf "$DEST/binaryen.tar.gz" -C "$DEST" --strip-components=2 \
  --wildcards '*/bin/wasm-opt'
rm -f "$DEST/binaryen.tar.gz"
chmod +x "$DEST/wasm-opt"
"$DEST/wasm-opt" --version
