#!/bin/bash
# Grace and Glow starten op een Mac (dubbelklikken)
cd "$(dirname "$0")" || exit 1

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker Desktop is niet gevonden. Installeer het via https://www.docker.com/products/docker-desktop/ en start dit script opnieuw."
  read -r -p "Druk op Enter om te sluiten"; exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Docker Desktop staat nog niet aan. Even starten..."
  open -a Docker
  for _ in $(seq 1 60); do sleep 3; docker info >/dev/null 2>&1 && break; done
  docker info >/dev/null 2>&1 || { echo "Docker Desktop start niet. Open het zelf en probeer opnieuw."; read -r -p "Druk op Enter"; exit 1; }
fi

if [ ! -f .env ]; then
  echo "Eerste keer starten: kies een wachtwoord voor de app."
  while true; do
    read -r -s -p "Wachtwoord (minstens 8 tekens): " W1; echo
    read -r -s -p "Nog een keer: " W2; echo
    if [ "$W1" != "$W2" ]; then echo "De wachtwoorden zijn niet gelijk."; elif [ ${#W1} -lt 8 ]; then echo "Te kort."; elif [[ "$W1" == *"'"* ]]; then echo "Gebruik geen apostrof (') in het wachtwoord."; else break; fi
  done
  while IFS= read -r regel; do
    case "$regel" in ADMIN_PASSWORD=*) printf "ADMIN_PASSWORD='%s'\n" "$W1" ;; *) printf '%s\n' "$regel" ;; esac
  done < .env.example > .env
  chmod 600 .env
fi

PORT=$(grep -E '^PORT=[0-9]+' .env | head -1 | cut -d= -f2); PORT=${PORT:-3000}
ADRESSEN=""
for IF in en0 en1 en2; do IP=$(ipconfig getifaddr "$IF" 2>/dev/null) && [ -n "$IP" ] && ADRESSEN="$ADRESSEN,http://$IP:$PORT"; done
NAAM=$(scutil --get LocalHostName 2>/dev/null) && ADRESSEN="$ADRESSEN,http://$NAAM.local:$PORT"
export APP_ADRESSEN="${ADRESSEN#,}"

echo "Grace and Glow wordt gestart (de eerste keer duurt dit een paar minuten)..."
docker compose up -d --build || { echo "Starten mislukt."; read -r -p "Druk op Enter"; exit 1; }
sleep 3
open "http://localhost:$PORT"
echo
echo "Grace and Glow draait."
echo "Op deze computer: http://localhost:$PORT"
echo "Op je telefoon of tablet (zelfde wifi):"
echo "$APP_ADRESSEN" | tr ',' '\n' | sed 's/^/  /'
