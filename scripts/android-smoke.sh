#!/usr/bin/env bash
# Проверка APK в эмуляторе Android (GitHub Actions): установка, запуск, нет падений, снимок экрана.
set -u
APK=$(ls out/*.apk | head -n 1)
echo "APK: $APK"
adb install -r -g "$APK" || exit 1
adb logcat -c
adb shell am start -W -n com.messangego.app/.MainActivity
sleep 25
adb exec-out screencap -p > android-start.png
adb logcat -d > android-logcat.txt
echo "--- сообщения приложения ---"
grep -iE "Capacitor|chromium|AndroidRuntime" android-logcat.txt | tail -n 40
if grep -q "FATAL EXCEPTION" android-logcat.txt; then echo "Приложение упало"; exit 1; fi
if [ -z "$(adb shell pidof com.messangego.app)" ]; then echo "Приложение не работает после запуска"; exit 1; fi
echo "Приложение запустилось и работает"
