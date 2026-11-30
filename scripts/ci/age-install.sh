#!/usr/bin/env bash
# AC-236: age v1.3.2, el binario oficial de linux-amd64, con su sha256 comprobado (el del asset de la release de GitHub).
# Lo usan el composite .github/actions/prod-backup y el ensayo prod-backup-rehearsal de ci.yml.
#   bash scripts/ci/age-install.sh <carpeta>   (deja age y age-keygen en <carpeta>)
set -euo pipefail
dest=${1:?falta la carpeta}
version=v1.3.2
sha256=cbe24006683f8eb669266162894b9a522a1af52f2665fbc63a4bb032ed26ac10
if [ -x "$dest/age" ] && [ "$("$dest/age" --version)" = "$version" ]; then exit 0; fi
mkdir -p "$dest"
tarball=$(mktemp)
curl --fail --silent --show-error --location --retry 3 --output "$tarball" "https://github.com/FiloSottile/age/releases/download/${version}/age-${version}-linux-amd64.tar.gz"
echo "${sha256}  ${tarball}" | sha256sum --check --quiet
tar -xzf "$tarball" -C "$dest" --strip-components=1 age/age age/age-keygen
rm -f "$tarball"
echo "age $("$dest/age" --version) en ${dest}"
