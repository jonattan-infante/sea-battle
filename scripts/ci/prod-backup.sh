#!/usr/bin/env bash
# AC-236: la copia de player_progress de prod, antes de cada deploy (BACKLOG, AC-236, y «Decisiones de Jonattan del
# 2026-11-30», §3). La llama el composite .github/actions/prod-backup, en el job deploy-production antes del deploy y en
# el ensayo prod-backup-rehearsal; en local corre igual, con los binarios de Postgres en PG_BIN y age en el PATH.
#   1. Contra prod, en una sola transacción REPEATABLE READ de solo lectura: la versión, el recuento, el md5 de la tabla
#      (todas sus filas en texto, por user_id con la intercalación C) y el sha256 de la 1.ª fila; y pg_dump --snapshot de
#      esa misma foto (AC-182 a, 1).
#   2. Lo restaura en un clúster temporal (initdb, solo socket Unix), que tiene que ser de la misma versión mayor que prod,
#      y compara el recuento, el md5 y la 1.ª fila (AC-182 a, 2).
#   3. Registra las filas por "v" y las que tienen stock (AC-289, paso 9). Solo recuentos y hashes, sin datos de jugadores.
#   4. Cifra el volcado con age para los destinatarios de AC236_RECIPIENTS y deja en AC236_OUT solo el .age, ac236.json y
#      resumen.md. El volcado en claro vive en un directorio temporal (0700) que se borra al salir, con éxito o sin él.
# Si algo falla, sale con 1 y escribe en AC236_OUT/fallo.txt la etapa: clave, origen, restauración, comparación o cifrado.
# La URL de la BD va en AC236_SRC y el script no la imprime.
#   AC236_SRC=postgresql://… AC236_RECIPIENTS=.github/age/prod-backup.pub AC236_OUT=out PG_BIN=… bash scripts/ci/prod-backup.sh
#   bash scripts/ci/prod-backup.sh --check-recipients <archivo>   (solo la clave pública: sale con 1 con el marcador)
set -euo pipefail

# La clave pública de age: las líneas que no son comentario ni están vacías tienen que ser destinatarios X25519 (age1 y 58
# caracteres bech32), y tiene que haber al menos 1. El marcador del repo, mientras Jonattan no ponga la suya, no lo es
check_recipients() {
  local file=$1 n=0 line
  if [ ! -f "$file" ]; then
    echo "AC-236: no existe la clave pública de age ($file): no hay copia ni deploy"
    return 1
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    case "$line" in '' | '#'*) continue ;; esac
    if [[ $line == PENDIENTE-DE-JONATTAN* ]]; then
      echo "AC-236: la clave pública de age ($file) es todavía el marcador: falta la de Jonattan (age-keygen -y); no hay copia ni deploy"
      return 1
    fi
    if [[ ! $line =~ ^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$ ]]; then
      echo "AC-236: $file no tiene una clave pública de age válida (línea «${line:0:40}»): mientras siga así, no hay copia ni deploy"
      return 1
    fi
    n=$((n + 1))
  done < "$file"
  if [ "$n" -lt 1 ]; then
    echo "AC-236: $file no tiene ninguna clave pública de age: no hay copia ni deploy"
    return 1
  fi
  echo "AC-236: la clave pública de age de $file tiene $n destinatario(s)"
}

if [ "${1:-}" = --check-recipients ]; then
  check_recipients "${2:?falta el archivo}"
  exit
fi

: "${AC236_SRC:?falta AC236_SRC, la URL de la BD de origen}"
: "${AC236_RECIPIENTS:?falta AC236_RECIPIENTS, la clave pública de age}"
: "${AC236_OUT:?falta AC236_OUT, la carpeta de salida}"
PG_BIN=${PG_BIN:-}
pg() { if [ -n "$PG_BIN" ]; then "$PG_BIN/$1" "${@:2}"; else "$@"; fi; }

stage=clave
WORK=$(mktemp -d "${TMPDIR:-/tmp}/ac236-work.XXXXXX")
chmod 0700 "$WORK"
mkdir -p "$AC236_OUT"
rm -f "$AC236_OUT/fallo.txt"
started=0
finish() {
  local rc=$?
  if [ "$started" = 1 ]; then pg pg_ctl -D "$WORK/pg" -m immediate stop > /dev/null 2>&1 || true; fi
  rm -rf "$WORK"
  if [ "$rc" -ne 0 ]; then
    echo "$stage" > "$AC236_OUT/fallo.txt"
    echo "AC-236: FALLO en la etapa «${stage}» (salida ${rc}): no hay copia y el job no despliega"
  fi
  [ -d "$WORK" ] || echo "AC-236: el directorio temporal, con el volcado en claro si lo hubo, está borrado"
  exit "$rc"
}
trap finish EXIT

check_recipients "$AC236_RECIPIENTS"
command -v age > /dev/null || { echo "AC-236: falta age en el PATH"; exit 1; }

# Las mismas reglas de texto en las 2 sesiones: el md5 de las filas no puede depender del huso, del formato de fechas ni
# de la intercalación de cada servidor
SESSION="SET TimeZone = 'UTC'; SET DateStyle = 'ISO, YMD'; SET extra_float_digits = 1;"
TABLE_SUMS="SELECT count(*) AS n, coalesce(md5(string_agg(p::text, E'\\n' ORDER BY p.user_id COLLATE \"C\")), '-') AS md5 FROM player_progress p \\gset
SELECT coalesce((SELECT encode(sha256(convert_to(p::text, 'UTF8')), 'hex') FROM player_progress p ORDER BY p.user_id COLLATE \"C\" LIMIT 1), '-') AS row1 \\gset"

# 1. Prod: la foto, sus números y el volcado de esa misma foto
stage=origen
export AC236_DUMP="$WORK/player_progress.dump"
cat > "$WORK/origen.sql" <<SQL
\set ON_ERROR_STOP on
$SESSION
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snap, current_setting('server_version_num') AS vnum, current_setting('server_version') AS vstr \gset
\setenv AC236_SNAPSHOT :snap
$TABLE_SUMS
\! "\${AC236_PG_DUMP}" --format=custom --no-owner --no-privileges --table=public.player_progress --snapshot="\$AC236_SNAPSHOT" --file="\$AC236_DUMP" --dbname="\$AC236_SRC"; echo \$? > "\$AC236_DUMP.rc"
COMMIT;
\echo vnum=:vnum
\echo vstr=:vstr
\echo snap=:snap
\echo n=:n
\echo md5=:md5
\echo row1=:row1
SQL
export AC236_PG_DUMP
AC236_PG_DUMP=$(if [ -n "$PG_BIN" ]; then echo "$PG_BIN/pg_dump"; else command -v pg_dump; fi)
pg psql -X -q -A -t -v ON_ERROR_STOP=1 --dbname="$AC236_SRC" -f "$WORK/origen.sql" > "$WORK/origen.out"
val() { sed -n "s/^$1=//p" "$2" | tail -1; }
src_vnum=$(val vnum "$WORK/origen.out")
src_vstr=$(val vstr "$WORK/origen.out")
src_n=$(val n "$WORK/origen.out")
src_md5=$(val md5 "$WORK/origen.out")
src_row1=$(val row1 "$WORK/origen.out")
dump_rc=$(cat "$AC236_DUMP.rc" 2> /dev/null || echo sin-salida)
if [ "$dump_rc" != 0 ] || [ ! -s "$AC236_DUMP" ]; then
  echo "AC-236 (a): pg_dump no terminó bien (salida ${dump_rc})"
  exit 1
fi
pg pg_restore --list "$AC236_DUMP" > "$WORK/lista.txt"
grep -q 'TABLE DATA public player_progress' "$WORK/lista.txt" || { echo "AC-236 (a): el volcado no trae los datos de player_progress"; exit 1; }
echo "AC-236 (a): prod con PostgreSQL ${src_vstr}; en la misma foto: ${src_n} filas, md5 de la tabla ${src_md5}, sha256 de la 1.ª fila ${src_row1}"

# 2. La restauración, en un clúster temporal de la misma versión mayor que prod
stage=restauración
src_major=$((src_vnum / 10000))
pg initdb -D "$WORK/pg" -U postgres --auth=trust --encoding=UTF8 --no-sync > "$WORK/initdb.log"
dst_major=$(cut -d. -f1 "$WORK/pg/PG_VERSION")
if [ "$dst_major" != "$src_major" ]; then
  echo "AC-236 (b): el clúster de la restauración es de PostgreSQL ${dst_major} y prod de ${src_major}: tienen que ser de la misma versión mayor"
  exit 1
fi
mkdir -m 0700 "$WORK/sock"
started=1
pg pg_ctl -D "$WORK/pg" -o "-c listen_addresses='' -c unix_socket_directories='$WORK/sock' -c fsync=off" -l "$WORK/pg.log" -w start > /dev/null
pg pg_restore --exit-on-error --no-owner --no-privileges --host="$WORK/sock" --username=postgres --dbname=postgres "$AC236_DUMP"
cat > "$WORK/copia.sql" <<SQL
\set ON_ERROR_STOP on
$SESSION
SELECT current_setting('server_version') AS vstr \gset
$TABLE_SUMS
SELECT coalesce(string_agg(v || ':' || c, ' ' ORDER BY v), '-') AS byv FROM (SELECT coalesce(state->>'v', 'sin-v') AS v, count(*) AS c FROM player_progress GROUP BY 1) t \gset
SELECT count(*) FILTER (WHERE state ? 'stock') AS stock FROM player_progress \gset
\echo vstr=:vstr
\echo n=:n
\echo md5=:md5
\echo row1=:row1
\echo byv=:byv
\echo stock=:stock
SQL
pg psql -X -q -A -t -v ON_ERROR_STOP=1 --host="$WORK/sock" --username=postgres --dbname=postgres -f "$WORK/copia.sql" > "$WORK/copia.out"
dst_vstr=$(val vstr "$WORK/copia.out")
dst_n=$(val n "$WORK/copia.out")
dst_md5=$(val md5 "$WORK/copia.out")
dst_row1=$(val row1 "$WORK/copia.out")
byv=$(val byv "$WORK/copia.out")
stock=$(val stock "$WORK/copia.out")

stage=comparación
if [ "$dst_n" != "$src_n" ] || [ "$dst_md5" != "$src_md5" ] || [ "$dst_row1" != "$src_row1" ]; then
  echo "AC-236 (b): la copia restaurada no es la de prod: ${dst_n} filas (prod ${src_n}), md5 ${dst_md5} (prod ${src_md5}), 1.ª fila ${dst_row1} (prod ${src_row1})"
  exit 1
fi
echo "AC-236 (b): restaurada en PostgreSQL ${dst_vstr} (la misma versión mayor, ${dst_major}): ${dst_n} filas, el mismo md5 y la 1.ª fila idéntica"
echo "AC-236 (b): filas por \"v\": ${byv}; con stock: ${stock}"

# 3. El cifrado: solo sale del directorio temporal el .age
stage=cifrado
at=$(date -u +%Y%m%dT%H%M%SZ)
name="player_progress-${at}.dump.age"
plain_bytes=$(stat -c %s "$AC236_DUMP")
plain_sha=$(sha256sum "$AC236_DUMP" | cut -d' ' -f1)
age --encrypt --recipients-file "$AC236_RECIPIENTS" --output "$WORK/$name" "$AC236_DUMP"
rm -f "$AC236_DUMP" "$AC236_DUMP.rc"
mv "$WORK/$name" "$AC236_OUT/$name"
age_bytes=$(stat -c %s "$AC236_OUT/$name")
age_sha=$(sha256sum "$AC236_OUT/$name" | cut -d' ' -f1)
echo "AC-236 (c): volcado en claro de ${plain_bytes} B, sha256 ${plain_sha}; cifrado con age en ${name}, ${age_bytes} B, sha256 ${age_sha}; el claro, borrado"

cat > "$AC236_OUT/ac236.json" <<JSON
{
 "at": "${at}",
 "prodVersion": "${src_vstr}",
 "restoreVersion": "${dst_vstr}",
 "rows": ${src_n},
 "md5": "${src_md5}",
 "row1Sha256": "${src_row1}",
 "byV": "${byv}",
 "withStock": ${stock},
 "dumpBytes": ${plain_bytes},
 "dumpSha256": "${plain_sha}",
 "ageFile": "${name}",
 "ageBytes": ${age_bytes},
 "ageSha256": "${age_sha}"
}
JSON
cat > "$AC236_OUT/resumen.md" <<MD
### AC-236: la copia de player_progress

| | |
|---|---|
| Prod | PostgreSQL ${src_vstr}; ${src_n} filas, md5 de la tabla \`${src_md5}\` |
| Restaurada | PostgreSQL ${dst_vstr}; las mismas filas, el mismo md5 y la 1.ª fila idéntica (sha256 \`${src_row1}\`) |
| Filas por "v" | ${byv} |
| Con stock | ${stock} |
| Volcado en claro (borrado) | ${plain_bytes} B, sha256 \`${plain_sha}\` |
| Cifrado con age | \`${name}\`, ${age_bytes} B, sha256 \`${age_sha}\` |
MD
stage=fin
