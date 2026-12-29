#!/usr/bin/env bash
# Appel de l'API locale : api.sh <décalage> <compte> <GET|POST> <chemin> [json] ; compte=rm|admin|gm|lecteur|super|rm-b ; MFA=1 pour une session AAL2.
G="http://127.0.0.1:$((5400+$1))"; PW=x; [ "${MFA:-0}" = 1 ] && PW=mfa
T=$(curl -s -X POST "$G/auth/v1/token?grant_type=password" -d "{\"email\":\"$2@synthetique.test\",\"password\":\"$PW\"}" | sed 's/.*"access_token":"\([^"]*\)".*/\1/')
curl -s -X "$3" "$G/functions/v1/revenue-api$4" -H "authorization: Bearer $T" -H 'content-type: application/json' ${5:+-d "$5"}; echo
