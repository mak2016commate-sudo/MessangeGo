#!/bin/bash
# Проверка подписи на Mac: одноразовый самоподписанный сертификат + настоящий .ipa MessangeGo.
# Такой подписи iPhone не поверит — здесь проверяется, что .ipa подписывается целиком и правильно собирается.
set -euo pipefail
cd "$(dirname "$0")/.."
ZS=../Vendor/zsign
T=$(mktemp -d); export HUB_TEST_DIR="$T"
SSL="$(brew --prefix openssl@3)/bin/openssl"
fail() { echo "::error::$1"; exit 1; }

gh release download -R mak2016commate-sudo/MessangeGo -p MessangeGo-iOS.ipa -O "$T/app.ipa"

"$SSL" req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/UID=HUBTEST001/CN=Hub Test Signer/OU=HUBTEST001/O=Hub Test" \
  -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning" \
  -keyout "$T/key.pem" -out "$T/cert.pem" 2>/dev/null
"$SSL" pkcs12 -export -inkey "$T/key.pem" -in "$T/cert.pem" -passout pass:1 -out "$T/modern.p12"
"$SSL" pkcs12 -export -legacy -inkey "$T/key.pem" -in "$T/cert.pem" -passout pass:1 -out "$T/legacy.p12"
"$SSL" pkcs12 -export -inkey "$T/key.pem" -in "$T/cert.pem" -passout pass: -out "$T/nopass.p12"
CERT=$("$SSL" x509 -in "$T/cert.pem" -outform DER | base64 | tr -d '\n')
cat > "$T/profile.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Name</key><string>Hub Test</string>
<key>TeamName</key><string>Hub Test</string>
<key>TeamIdentifier</key><array><string>HUBTEST001</string></array>
<key>ApplicationIdentifierPrefix</key><array><string>HUBTEST001</string></array>
<key>ExpirationDate</key><date>2099-01-01T00:00:00Z</date>
<key>DeveloperCertificates</key><array><data>$CERT</data></array>
<key>Entitlements</key><dict><key>application-identifier</key><string>HUBTEST001.*</string><key>com.apple.developer.team-identifier</key><string>HUBTEST001</string><key>get-task-allow</key><false/><key>beta-reports-active</key><true/><key>keychain-access-groups</key><array><string>HUBTEST001.*</string><string>com.apple.token</string></array></dict>
</dict></plist>
PLIST
"$SSL" cms -sign -binary -nodetach -noindef -outform DER -signer "$T/cert.pem" -inkey "$T/key.pem" -in "$T/profile.plist" -out "$T/test.mobileprovision"

# библиотека подписывает только сертификатами Apple; на время проверки разрешаем тестовый
trap 'git -C "$ZS" checkout -q -- src/openssl.cpp' EXIT
sed -i '' 's/0x9b16b75c == issuerHash/true/' "$ZS/src/openssl.cpp"

swift test 2>&1 | tee "$T/test.log" | tail -n 60 || {
  # строки вида 0050DA...:error: — обычные сообщения OpenSSL при подборе формата, а не провал проверки
  grep -E "error:|fatal|Fatal|signal|crash" "$T/test.log" | grep -vE "^[0-9A-F]{8,}:error" | sort -u | head -20 | while IFS= read -r l; do echo "::error::${l:0:300}"; done
  exit 1
}

BAD=0
bad() { echo "::error::$1"; BAD=1; }

one() { tr '\n' '|' < "$1" | tr -d '\0' | head -c "${2:-3500}"; }
APPID=HUBTEST001.com.messangego.app

# для сравнения: тот же .ipa подписывает штатная программа Apple тем же сертификатом и с теми же правами
mkdir "$T/apple" && ditto -x -k "$T/app.ipa" "$T/apple"
AA=$(ls -d "$T"/apple/Payload/*.app); cp "$T/test.mobileprovision" "$AA/embedded.mobileprovision"
cat > "$T/ent.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>application-identifier</key><string>$APPID</string><key>com.apple.developer.team-identifier</key><string>HUBTEST001</string><key>get-task-allow</key><false/><key>beta-reports-active</key><true/><key>keychain-access-groups</key><array><string>$APPID</string><string>com.apple.token</string></array></dict></plist>
PLIST
KC="$T/test.keychain-db"
{ security create-keychain -p t "$KC" && security unlock-keychain -p t "$KC" && security import "$T/legacy.p12" -k "$KC" -P 1 -T /usr/bin/codesign \
  && security set-key-partition-list -S apple-tool:,apple: -s -k t "$KC" > /dev/null \
  && security list-keychains -d user -s "$KC" $(security list-keychains -d user | tr -d '"') \
  && codesign -f -s "$("$SSL" x509 -in "$T/cert.pem" -noout -fingerprint -sha1 | sed 's/.*=//;s/://g')" --keychain "$KC" --timestamp=none --generate-entitlement-der --entitlements "$T/ent.plist" "$AA"; } > "$T/apple.txt" 2>&1 || true
{ codesign --verify --deep --strict --verbose=4 "$AA"; codesign -d --entitlements - --xml "$AA"; python3 -I Tests/verify.py "$AA" "$SSL" "$APPID"; } >> "$T/apple.txt" 2>&1 || true
echo "::notice::ОБРАЗЕЦ Apple: $(one "$T/apple.txt")"

for f in modern legacy; do
  mkdir "$T/$f" && ditto -x -k "$T/signed-$f.p12.ipa" "$T/$f"
  APP=$(ls -d "$T/$f"/Payload/*.app)
  cmp -s "$APP/embedded.mobileprovision" "$T/test.mobileprovision" || bad "$f: внутри нет профиля"
  grep -q "embedded.mobileprovision" "$APP/_CodeSignature/CodeResources" || bad "$f: профиль не учтён в подписи"
  test -x "$APP/App" || bad "$f: программа не запускаемая"
  codesign -dvv "$APP" > "$T/info.txt" 2>&1 || bad "$f: подпись не читается: $(head -c 200 "$T/info.txt")"
  grep -q "Identifier=com.messangego.app" "$T/info.txt" || bad "$f: не тот идентификатор"
  grep -q "TeamIdentifier=HUBTEST001" "$T/info.txt" || bad "$f: не та команда"
  python3 -I Tests/verify.py "$APP" "$SSL" "$APPID" > "$T/own.txt" 2>&1 || bad "$f: сверка подписи не прошла"
  echo "::notice::$f сверка: $(one "$T/own.txt")"
  # права и флаги должны совпасть с подписью Apple до байта
  for k in 'der=[0-9a-f]*' 'exec=[0-9a-f]*' 'cd0: v[0-9a-f]* flags=[0-9a-f]* hash=[0-9]* special=[0-9]*'; do
    A=$(grep -o "$k" "$T/apple.txt" || true); O=$(grep -o "$k" "$T/own.txt" || true)
    [ -n "$A" ] || bad "образец Apple не получился ($k)"
    [ "$A" = "$O" ] || bad "$f: отличается от подписи Apple: $O вместо $A"
  done
  echo "::notice::$f codesign: $(one "$T/info.txt")"
  RC=0; codesign -d --entitlements - --xml "$APP" > "$T/cs.xml" 2> "$T/cs.err" || RC=$?
  grep -q "HUBTEST001" "$T/cs.xml" || bad "$f: codesign не показал права (код $RC): $(tr '\n' ' ' < "$T/cs.err" | head -c 300) / $(tr -d '\0' < "$T/cs.xml" | tr '\n' ' ' | head -c 200)"
  # целостность: недоверие к тестовому сертификату допустимо, испорченные файлы — нет
  V=$(codesign --verify --deep --strict --verbose=2 "$APP" 2>&1 || true)
  V=${V//"$T"/}
  echo "::notice::$f: ${V//$'\n'/ | }"
  if grep -qiE "modified|altered|missing|invalid signature|invalid resource|not signed|sealed" <<< "$V"; then bad "$f: подпись не сходится с файлами"; fi
done
[ "$BAD" = 0 ] || exit 1
echo "::notice::Подпись проверена: новый и старый .p12"
