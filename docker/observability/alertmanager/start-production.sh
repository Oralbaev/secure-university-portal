#!/bin/sh
set -eu
umask 077

test -s /run/secrets/telegram-token
test -s /run/secrets/telegram-chat
awk 'NR != 1 || $0 !~ /^[0-9]+:[A-Za-z0-9_-]+$/ { exit 1 }' /run/secrets/telegram-token
awk '
  FNR == NR {
    if (NR != 1 || $0 !~ /^-?[1-9][0-9]*$/) exit 1
    chat = $0
    next
  }
  /bot_token:.*__TELEGRAM_BOT_TOKEN__/ {
    sub(/bot_token:.*/, "bot_token_file: /run/secrets/telegram-token")
  }
  { sub(/__TELEGRAM_CHAT_ID__/, chat); print }
' /run/secrets/telegram-chat /etc/alertmanager/alertmanager.yml > /tmp/alertmanager.yml

# Telegram client transport errors can include the token-bearing request URL.
pipe=/tmp/alertmanager-log
rm -f "$pipe"
mkfifo "$pipe"
awk '
  BEGIN { getline token < "/run/secrets/telegram-token" }
  {
    gsub(/\/bot[0-9]+(:|%3[Aa])[A-Za-z0-9_-]+/, "/bot[REDACTED]")
    if (token != "") gsub(token, "[REDACTED]")
    print
    fflush()
  }
' < "$pipe" &
exec /bin/alertmanager --config.file=/tmp/alertmanager.yml \
  --storage.path=/alertmanager --web.listen-address=0.0.0.0:9093 > "$pipe" 2>&1
