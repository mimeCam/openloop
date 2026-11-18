#!/usr/bin/env bash
set -o errexit
set -o nounset
set -o pipefail

SYSTEM_PACKAGES=(
    binutils
    unzip
    libc6-dev
    libcurl4-openssl-dev
    libpython3-dev
    libxml2-dev
    libncurses-dev
    libz3-dev
    pkg-config
    zlib1g-dev
)

log() { echo "system-check: $*" >&2; }

# Is the package (exact name or glob, e.g. 'libstdc++-*-dev') installed?
# Notes:
# - the '\n' in -f is load-bearing: without it a glob matching several
#   packages prints ALL their statuses on ONE line ('un ii ii ...'), and the
#   '^ii' anchor then only sees the alphabetically-first record. A box with
#   libgcc-10-dev=un + libgcc-11-dev=ii was reported MISSING this way.
# - no `grep -q` - with pipefail its early exit can SIGPIPE dpkg-query
#   and produce false negatives.
pkg_installed() {
    dpkg-query -W -f='${db:Status-Abbrev}\n' "$1" 2>/dev/null | grep '^ii' >/dev/null
}

# Log the dpkg status of one package (exact name or glob) exactly as this
# script sees it, so a disagreement between the check and reality (or between
# this box and another one) is visible right in the output.
log_pkg_status() {
    local pkg=$1 out=""
    out=$(dpkg-query -W -f='${Package}=${db:Status-Abbrev}\n' "$pkg" 2>/dev/null) || true
    out="${out//$'\n'/, }"
    out="${out% }"
    if [[ -z "$out" ]]; then
        log "$pkg: MISSING (dpkg has no record of it)"
    elif pkg_installed "$pkg"; then
        log "$pkg: installed (${out})"
    else
        log "$pkg: MISSING (${out})"
    fi
}

root_dir_help() {
    echo "Docker containers use a non-root 'node' (uid 1000) user that cannot write files owned by root, or traverse /root." >&2
    echo "Run as a different (non-root) user." >&2
    echo "" >&2
    echo "To create new user with 'node' username (different is OK):" >&2
    echo "useradd -m -s /bin/bash node" >&2
    echo "usermod -aG docker node" >&2
    echo "passwd node" >&2
    echo "su - node" >&2
    echo "" >&2
}

if [[ "$OSTYPE" != "linux-gnu"* ]]; then
    # macOS/Windows: system deps are handled elsewhere (Xcode / winget).
    exit 0
fi

# --- Detect missing packages (read-only; this script never installs anything).
gcc_version=$(gcc --version 2>/dev/null | head -1 | grep -oP '\d+' | head -1) || true
gcc_version_src="'gcc --version'"
if [[ -z "$gcc_version" ]]; then
    gcc_version=$(dpkg-query -W -f='${Package}' 'libgcc-*-dev' 2>/dev/null | grep -oP 'libgcc-\K\d+' | sort -n | tail -1) || true
    gcc_version_src="installed libgcc-*-dev packages"
fi
if [[ -z "$gcc_version" ]]; then
    gcc_version=$(apt-cache search '^libgcc-[0-9]+-dev$' 2>/dev/null | grep -oP 'libgcc-\K\d+' | sort -n | tail -1) || true
    gcc_version_src="apt-cache - newest version AVAILABLE in apt, not necessarily installed"
fi

missing=()
for pkg in "${SYSTEM_PACKAGES[@]}"; do
    log_pkg_status "$pkg"
    pkg_installed "$pkg" || missing+=("$pkg")
done
log "gcc major version: ${gcc_version:-unknown} (source: ${gcc_version_src})"
log_pkg_status build-essential
log_pkg_status 'libstdc++-*-dev'
log_pkg_status 'libgcc-*-dev'

# Swift bundles C++ code (BoringSSL in swift-crypto / swift-nio-ssl); without
# the C++ standard-library headers the build fails at '#include <memory>'.
# Any installed gcc version's headers are fine - do not guess/require one
# exact version (an apt-cache-derived guess can mismatch what is installed).
if ! pkg_installed build-essential && ! pkg_installed 'libstdc++-*-dev'; then
    missing+=(build-essential)
fi

cxx_versions=""
for d in /usr/include/c++/*; do
    if [[ -d "$d" ]]; then
        cxx_versions+="${d##*/} "
    fi
done
cxx_versions="${cxx_versions% }"
if [[ -n "$cxx_versions" ]]; then
    log "/usr/include/c++/ has headers for gcc versions: ${cxx_versions% }"
else
    log "/usr/include/c++/ is empty - no C++ standard-library headers on disk"
fi

# Ground truth the build actually depends on: can a C++ compiler on PATH
# resolve '#include <memory>'? dpkg status can look fine while the Swift
# toolchain's clang still misses the headers (e.g. swiftly clang built for a
# different Ubuntu than this box, expecting another libstdc++ major version).
cxx_probe_failed=0
cxx_fix=""
cxx_gcc_sel=""
cxx_sel_major=""
cxx_probe="skipped - no clang++/g++ on PATH"
for compiler in clang++ g++; do
    command -v "$compiler" &>/dev/null || continue
    cxx_what="$compiler ($(command -v "$compiler"); $("$compiler" --version 2>/dev/null | head -1 || true))"
    if echo '#include <memory>' | "$compiler" -E -x c++ - >/dev/null 2>&1; then
        cxx_probe="OK - $cxx_what resolves it"
    else
        cxx_probe="FAILED - $cxx_what cannot resolve '#include <memory>'"
        cxx_probe_failed=1
        # Which gcc installation did the compiler commit to? Its major
        # version names the libstdc++-N-dev that must provide
        # /usr/include/c++/N. Ask the compiler - do not guess from apt.
        cxx_gcc_sel=$(echo | "$compiler" -v -E -x c++ - 2>&1 | sed -n 's/^Selected GCC installation: //p' | tail -1) || true
        if [[ -n "$cxx_gcc_sel" ]]; then
            cxx_sel_major=$(printf '%s\n' "$cxx_gcc_sel" | grep -oE '[0-9]+$') || true
            if [[ -n "$cxx_sel_major" && ! -d "/usr/include/c++/$cxx_sel_major" ]]; then
                cxx_fix="libstdc++-${cxx_sel_major}-dev"
                log "compiler committed to GCC $cxx_sel_major ($cxx_gcc_sel), but /usr/include/c++/$cxx_sel_major is missing (on disk: ${cxx_versions:-none})"
            else
                log "compiler committed to GCC installation: $cxx_gcc_sel (major: ${cxx_sel_major:-unknown})"
            fi
        fi
    fi
    break
done
log "#include <memory> probe: $cxx_probe"

# --- Never install - just print the one command to run as root. ---------------
print_install_cmd() {
    echo "    sudo apt-get update && sudo apt-get install -y $*" >&2
}

if [ "$(id -u)" -eq 0 ] || [[ "$PWD" == /root/* ]]; then
    echo "Error: Running as root or under /root/ is not supported." >&2
    echo "This script does not install system packages itself." >&2
    root_dir_help
    if [[ ${#missing[@]} -gt 0 ]]; then
        echo "Also, these system packages are missing: ${missing[*]}" >&2
        echo "Run this one command as root to install them:" >&2
        print_install_cmd "${missing[@]}"
    fi
    exit 1
fi

failed=0
if [[ ${#missing[@]} -gt 0 ]]; then
    echo "Error: required system packages are missing:" >&2
    printf '  - %s\n' "${missing[@]}" >&2
    echo "" >&2
    echo "Run this one command as root to install them, then re-run './install.sh' as your regular user:" >&2
    echo "" >&2
    print_install_cmd "${missing[@]}"
    echo "" >&2
    failed=1
fi

if [[ $cxx_probe_failed -eq 1 ]]; then
    echo "Error: the C++ compiler on PATH cannot resolve '#include <memory>' - the Swift" >&2
    echo "build WILL fail in BoringSSL (swift-crypto / swift-nio-ssl) later, exactly there." >&2
    echo "" >&2
    if [[ -n "$cxx_fix" ]]; then
        echo "Diagnosis (read from the compiler, not guessed): it committed to gcc $cxx_sel_major" >&2
        echo "because libgcc-$cxx_sel_major-dev is installed, but the C++ headers for that" >&2
        echo "version are missing - /usr/include/c++/ only has: ${cxx_versions:-none}." >&2
        echo "Clang always picks the newest installed gcc and never falls back, so the" >&2
        echo "libstdc++ headers you DO have are invisible to it. Install the matching pair:" >&2
        echo "" >&2
        print_install_cmd "$cxx_fix"
        echo "    rm -rf .build && ./install.sh" >&2
    else
        echo "Package status and the probe disagree (see the 'system-check:' lines above):" >&2
        echo "this is a compiler/toolchain mismatch - e.g. swiftly's clang expects a gcc/" >&2
        echo "libstdc++ major version other than the one installed. Try the full toolchain," >&2
        echo "then rebuild from scratch:" >&2
        echo "" >&2
        print_install_cmd build-essential
        echo "    rm -rf .build && ./install.sh" >&2
    fi
    echo "" >&2
    failed=1
fi

if [[ $failed -eq 1 ]]; then
    exit 1
fi

exit 0
