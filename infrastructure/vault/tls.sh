#!/bin/sh
set -eu
umask 077

for dir in /vault/data /vault/audit /approle /tls; do
  chmod 0700 "$dir"
  chown 100:1000 "$dir"
done
chmod 0700 /operator
chmod 0755 /ca

# Never replace a working CA or a partially provisioned identity.
if [ -f /operator/ca.key ] || [ -f /ca/ca.crt ] || [ -f /tls/server.key ] || [ -f /tls/server.crt ]; then
  test -s /ca/ca.crt && test -s /tls/server.key && test -s /tls/server.crt
  test "$(openssl x509 -in /tls/server.crt -pubkey -noout)" = "$(openssl pkey -in /tls/server.key -pubout)"
  chmod 0444 /ca/ca.crt /tls/server.crt
  chmod 0400 /tls/server.key
  chown 100:1000 /tls/server.key /tls/server.crt
  exec openssl verify -CAfile /ca/ca.crt -verify_hostname vault /tls/server.crt
fi

work=$(mktemp -d /operator/tls.XXXXXX)
cd "$work"
openssl req -x509 -newkey rsa:3072 -noenc -days 365 -subj '/CN=UNINET local Vault CA' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout ca.key -out ca.crt
openssl req -newkey rsa:3072 -noenc -subj '/CN=vault' -keyout server.key -out server.csr
printf '%s\n' 'subjectAltName=DNS:vault' 'extendedKeyUsage=serverAuth' 'keyUsage=digitalSignature,keyEncipherment' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 90 -extfile server.ext -out server.crt
openssl verify -CAfile ca.crt -verify_hostname vault server.crt

mv ca.key /operator/ca.key
cp ca.crt /ca/ca.crt
cp server.crt /tls/server.crt
mv server.key /tls/server.key
chmod 0444 /ca/ca.crt /tls/server.crt
chmod 0400 /tls/server.key
chown 100:1000 /tls/server.key /tls/server.crt
rm -f ca.crt ca.srl server.csr server.crt server.ext
cd /operator
rmdir "$work"
