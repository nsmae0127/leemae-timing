#!/usr/bin/env bash
set -euo pipefail

certificate_path="${TIMING_TOSS_MTLS_CERTIFICATE:-}"
private_key_path="${TIMING_TOSS_MTLS_PRIVATE_KEY:-}"
minimum_valid_days="${TIMING_TOSS_MTLS_MINIMUM_VALID_DAYS:-30}"
local_only=false

usage() {
  cat <<'USAGE'
Usage:
  verify-apps-in-toss-mtls.sh --cert <client-cert.pem> --key <client-key.pem> [options]

Options:
  --local-only                 Skip the Apps in Toss network probe.
  --minimum-valid-days <days>  Reject a certificate expiring sooner (default: 30).
  -h, --help                   Show this help.

The certificate/key paths can also be supplied through
TIMING_TOSS_MTLS_CERTIFICATE and TIMING_TOSS_MTLS_PRIVATE_KEY.
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --cert)
      [ "$#" -ge 2 ] || { echo "--cert requires a path." >&2; exit 64; }
      certificate_path="$2"
      shift 2
      ;;
    --key)
      [ "$#" -ge 2 ] || { echo "--key requires a path." >&2; exit 64; }
      private_key_path="$2"
      shift 2
      ;;
    --local-only)
      local_only=true
      shift
      ;;
    --minimum-valid-days)
      [ "$#" -ge 2 ] || { echo "--minimum-valid-days requires a value." >&2; exit 64; }
      minimum_valid_days="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 64
      ;;
  esac
done

if [ -z "$certificate_path" ] || [ -z "$private_key_path" ]; then
  usage >&2
  exit 64
fi
if [[ ! "$minimum_valid_days" =~ ^[0-9]+$ ]] || [ "$minimum_valid_days" -gt 180 ]; then
  echo "--minimum-valid-days must be an integer between 0 and 180." >&2
  exit 64
fi
for command_name in awk curl date grep mktemp openssl sed; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command is missing: $command_name" >&2
    exit 69
  fi
done
if [ ! -f "$certificate_path" ] || [ ! -r "$certificate_path" ]; then
  echo "The mTLS certificate is not a readable regular file." >&2
  exit 66
fi
if [ ! -f "$private_key_path" ] || [ ! -r "$private_key_path" ]; then
  echo "The mTLS private key is not a readable regular file." >&2
  exit 66
fi

export LC_ALL=C
umask 077
temporary_directory="$(mktemp -d "${TMPDIR:-/tmp}/timing-mtls-check.XXXXXX")"
cleanup() {
  rm -rf "$temporary_directory"
}
trap cleanup EXIT

if ! openssl x509 -in "$certificate_path" -noout >/dev/null 2>&1; then
  echo "The certificate is not a valid PEM X.509 certificate." >&2
  exit 65
fi
if ! openssl pkey -in "$private_key_path" -passin pass: -noout >/dev/null 2>&1; then
  echo "The private key is not a supported unencrypted PEM private key." >&2
  exit 65
fi

certificate_public_key_hash="$({
  openssl x509 -in "$certificate_path" -pubkey -noout |
    openssl pkey -pubin -outform DER 2>/dev/null |
    openssl dgst -sha256 -r
} | awk '{print $1}')"
private_key_public_key_hash="$({
  openssl pkey -in "$private_key_path" -passin pass: -pubout -outform DER 2>/dev/null |
    openssl dgst -sha256 -r
} | awk '{print $1}')"
if [ -z "$certificate_public_key_hash" ] ||
   [ "$certificate_public_key_hash" != "$private_key_public_key_hash" ]; then
  echo "The certificate and private key do not match." >&2
  exit 65
fi

if ! openssl x509 -in "$certificate_path" -purpose -noout 2>/dev/null |
  grep -q '^SSL client : Yes$'; then
  echo "The certificate is not valid for TLS client authentication." >&2
  exit 65
fi

parse_certificate_time() {
  local value="$1"
  if date -u -d "$value" +%s >/dev/null 2>&1; then
    date -u -d "$value" +%s
    return
  fi

  date -u -j -f '%b %e %T %Y %Z' "$value" +%s 2>/dev/null
}

not_before_text="$(openssl x509 -in "$certificate_path" -startdate -noout | awk -F= '{print substr($0, index($0, "=") + 1)}')"
not_after_text="$(openssl x509 -in "$certificate_path" -enddate -noout | awk -F= '{print substr($0, index($0, "=") + 1)}')"
if ! not_before_epoch="$(parse_certificate_time "$not_before_text")" ||
   ! not_after_epoch="$(parse_certificate_time "$not_after_text")"; then
  echo "The certificate validity period could not be parsed." >&2
  exit 65
fi

now_epoch="$(date -u +%s)"
minimum_not_after_epoch="$((now_epoch + minimum_valid_days * 86400))"
if [ "$now_epoch" -lt "$not_before_epoch" ]; then
  echo "The mTLS certificate is not valid yet." >&2
  exit 65
fi
if [ "$now_epoch" -ge "$not_after_epoch" ]; then
  echo "The mTLS certificate has expired." >&2
  exit 65
fi
if [ "$not_after_epoch" -lt "$minimum_not_after_epoch" ]; then
  echo "The mTLS certificate expires in fewer than $minimum_valid_days days." >&2
  exit 65
fi

echo "Local mTLS material check passed (expires: $not_after_text)."
if [ "$local_only" = true ]; then
  exit 0
fi

response_file="$temporary_directory/response.json"
error_file="$temporary_directory/curl-error.log"
probe_code="timing-mtls-preflight-$(date -u +%Y%m%dT%H%M%SZ)-$$"
request_body="$(printf '{"authorizationCode":"%s","referrer":"SANDBOX"}' "$probe_code")"
api_url="https://apps-in-toss-api.toss.im/api-partner/v1/apps-in-toss/user/oauth2/generate-token"

if ! http_status="$(curl \
  --silent \
  --show-error \
  --output "$response_file" \
  --write-out '%{http_code}' \
  --connect-timeout 5 \
  --max-time 10 \
  --max-filesize 65536 \
  --proto '=https' \
  --tlsv1.2 \
  --cert-type PEM \
  --cert "$certificate_path" \
  --key-type PEM \
  --key "$private_key_path" \
  --header 'Content-Type: application/json' \
  --data "$request_body" \
  "$api_url" 2>"$error_file")"; then
  echo "The Apps in Toss mTLS network probe failed." >&2
  sed -n '1,3p' "$error_file" >&2
  exit 69
fi

invalid_grant=false
if grep -Eq '"error"[[:space:]]*:[[:space:]]*"invalid_grant"' "$response_file"; then
  invalid_grant=true
elif grep -Eq '"resultType"[[:space:]]*:[[:space:]]*"FAIL"' "$response_file" &&
     grep -Eq '"errorCode"[[:space:]]*:[[:space:]]*"(INVALID_GRANT|INVALID_PARAMETER|OAUTH_ISSUE_TOKEN_ERROR)"' "$response_file"; then
  invalid_grant=true
fi

if [[ ! "$http_status" =~ ^[24][0-9]{2}$ ]] || [ "$invalid_grant" != true ]; then
  echo "The Apps in Toss endpoint returned an unexpected preflight response (HTTP $http_status)." >&2
  exit 69
fi

echo "Apps in Toss mTLS transport check passed (HTTP $http_status, expected invalid grant)."
echo "A real Sandbox appLogin -> generate-token -> login-me test is still required before release."
