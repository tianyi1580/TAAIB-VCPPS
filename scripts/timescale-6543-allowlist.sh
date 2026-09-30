#!/bin/bash
# Restrict host-published Timescale TCP 6543 to Application + WebServer only.
#
# WHY raw PREROUTING (not firewalld INPUT / DOCKER-USER --dport 6543):
#   Docker DNAT rewrites 6543 -> container:5432 in nat PREROUTING.
#   After DNAT, filter rules matching --dport 6543 never hit (counters stay 0).
#   raw PREROUTING runs BEFORE nat DNAT, so --dport 6543 still matches.
#
# WHERE: Database VM only (publishes timescaledb 6543:5432), e.g. 45.17.104.83
# NOT in docker-compose — compose cannot lock host DNAT; do not bind 127.0.0.1:6543.
#
# Install (once on .83):
#   sudo install -m 755 scripts/timescale-6543-allowlist.sh /usr/local/sbin/taaib-timescale-6543-allowlist.sh
#   sudo install -m 644 scripts/taaib-timescale-6543-allowlist.service /etc/systemd/system/
#   sudo systemctl daemon-reload
#   sudo systemctl enable --now taaib-timescale-6543-allowlist.service
#
# Re-apply after docker compose up / docker restart (iptables may be rewritten):
#   sudo systemctl start taaib-timescale-6543-allowlist.service
#   # or: sudo /usr/local/sbin/taaib-timescale-6543-allowlist.sh
#
# Override allowlist:
#   sudo ALLOW_IPS="45.17.104.82 45.17.104.90" /usr/local/sbin/taaib-timescale-6543-allowlist.sh

set -euo pipefail

PORT="${PORT:-6543}"
CHAIN="${CHAIN:-TAAIB-TS-6543}"
# shellcheck disable=SC2206
ALLOW_IPS=(${ALLOW_IPS:-45.17.104.82 45.17.104.90})

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run as root (sudo)." >&2
  exit 1
fi

if ! command -v iptables >/dev/null 2>&1; then
  echo "iptables not found" >&2
  exit 1
fi

# Prefer the same backend Docker uses (legacy on many openSUSE hosts).
IPT="iptables"
if command -v iptables-legacy >/dev/null 2>&1; then
  if iptables-legacy -t nat -L DOCKER -n >/dev/null 2>&1; then
    IPT="iptables-legacy"
  fi
fi

ensure_chain() {
  if ! $IPT -t raw -L "$CHAIN" -n >/dev/null 2>&1; then
    $IPT -t raw -N "$CHAIN"
  fi
  $IPT -t raw -F "$CHAIN"
}

ensure_jump() {
  if ! $IPT -t raw -C PREROUTING -p tcp --dport "$PORT" -j "$CHAIN" 2>/dev/null; then
    $IPT -t raw -I PREROUTING 1 -p tcp --dport "$PORT" -j "$CHAIN"
  fi
}

remove_stale_inline_rules() {
  # Older one-shot ACCEPT/DROP lines inserted directly into PREROUTING (pre-chain).
  local ip
  for ip in "${ALLOW_IPS[@]}"; do
    while $IPT -t raw -C PREROUTING -p tcp -s "$ip" --dport "$PORT" -j ACCEPT 2>/dev/null; do
      $IPT -t raw -D PREROUTING -p tcp -s "$ip" --dport "$PORT" -j ACCEPT
    done
  done
  while $IPT -t raw -C PREROUTING -p tcp --dport "$PORT" -j DROP 2>/dev/null; do
    $IPT -t raw -D PREROUTING -p tcp --dport "$PORT" -j DROP
  done
}

# Optional cleanup of ineffective DOCKER-USER --dport 6543 rules (post-DNAT miss).
remove_ineffective_docker_user() {
  local ip
  for ip in "${ALLOW_IPS[@]}"; do
    while $IPT -C DOCKER-USER -p tcp -s "$ip" --dport "$PORT" -j ACCEPT 2>/dev/null; do
      $IPT -D DOCKER-USER -p tcp -s "$ip" --dport "$PORT" -j ACCEPT || true
    done
  done
  while $IPT -C DOCKER-USER -p tcp --dport "$PORT" -j DROP 2>/dev/null; do
    $IPT -D DOCKER-USER -p tcp --dport "$PORT" -j DROP || true
  done
}

ensure_chain
remove_stale_inline_rules
remove_ineffective_docker_user

for ip in "${ALLOW_IPS[@]}"; do
  $IPT -t raw -A "$CHAIN" -s "$ip" -j ACCEPT
done
$IPT -t raw -A "$CHAIN" -j DROP

ensure_jump

echo "Applied ($IPT -t raw): tcp/$PORT allow ${ALLOW_IPS[*]} else DROP"
$IPT -t raw -L "$CHAIN" -n -v --line-numbers
$IPT -t raw -L PREROUTING -n -v --line-numbers | head -n 20
