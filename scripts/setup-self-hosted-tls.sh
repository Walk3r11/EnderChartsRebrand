#!/bin/sh
set -eu
umask 077
root=${1:-.tls}
mkdir "$root"
openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 3650 \
  -subj '/CN=EnderCharts internal CA' -keyout "$root/ca.key" -out "$root/ca.crt"
for host in postgres redis; do
  openssl req -new -newkey rsa:3072 -nodes -subj "/CN=$host" \
    -keyout "$root/$host.key" -out "$root/$host.csr"
  printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\n' "$host" > "$root/$host.extensions"
  openssl x509 -req -in "$root/$host.csr" -CA "$root/ca.crt" -CAkey "$root/ca.key" \
    -CAcreateserial -out "$root/$host.crt" -days 397 -sha256 -extfile "$root/$host.extensions"
  rm "$root/$host.csr" "$root/$host.extensions"
done
chmod 644 "$root/ca.crt" "$root/postgres.crt" "$root/redis.crt"
printf 'Internal PostgreSQL and Redis certificates created. Store the CA signing key offline.\n'
