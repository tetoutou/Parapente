#!/bin/sh
# Construit la version ordinateur dans desktop/build. Il faut Go.
set -e
cd "$(dirname "$0")"
rm -rf www && cp -r ../app/src/main/assets/www www
[ "$1" = assets ] && exit
go run github.com/tc-hib/go-winres@v0.3.3 simply --arch amd64 --icon icon.png --manifest gui \
  --product-name Parapente --file-description Parapente --product-version 0.11.0.0 --file-version 0.11.0.0
mkdir -p build
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H=windowsgui" -o build/Parapente.exe .
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o build/parapente-linux .
