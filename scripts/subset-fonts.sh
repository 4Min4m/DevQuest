#!/usr/bin/env bash
# Rebuilds the self-hosted fonts in src/ui/design/fonts/ from the upstream sources (step 118). Run it only to
# update a font; the output is committed. Needs: pip install fonttools brotli.
#   Archivo      https://github.com/Omnibus-Type/Archivo        fonts/variable/Archivo[wdth,wght].ttf (2.001)
#   Red Hat Mono https://github.com/RedHatOfficial/RedHatFont   fonts/Mono/RedHatMono/variable/RedHatMono-VF.ttf (1.030)
# Both SIL Open Font License 1.1 (scripts/licenses/*-OFL.txt). Usage: scripts/subset-fonts.sh <archivo clone> <redhatfont clone>
set -euo pipefail
archivo=${1:?path to an Archivo clone}
redhat=${2:?path to a RedHatFont clone}
out=src/ui/design/fonts
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Latin (Basic, Latin-1, Extended-A), punctuation, currency, arrows, maths, box drawing and check marks:
# what the lessons and the terminal print. Anything else falls back to the system font.
latin='U+0000-024F,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0300-0301,U+2000-206F,U+20AC,U+2122,U+2190-21FF,U+2212,U+2215,U+2500-257F,U+2580-259F,U+25A0-25FF,U+2713,U+2717,U+FEFF,U+FFFD'

# Keep only the axis ranges the design uses: Archivo weight 400–800, width 100–125; Red Hat Mono weight 400–600.
fonttools varLib.instancer "$archivo/fonts/variable/Archivo[wdth,wght].ttf" wght=400:800 wdth=100:125 -o "$tmp/archivo.ttf"
fonttools varLib.instancer "$redhat/fonts/Mono/RedHatMono/variable/RedHatMono-VF.ttf" wght=400:600 -o "$tmp/mono.ttf"

for f in archivo mono; do
  pyftsubset "$tmp/$f.ttf" --unicodes="$latin" --layout-features='*' --flavor=woff2 \
    --output-file="$tmp/$f.woff2"
done
cp "$tmp/archivo.woff2" "$out/archivo-latin-var.woff2"
cp "$tmp/mono.woff2" "$out/red-hat-mono-latin-var.woff2"
ls -l "$out"
