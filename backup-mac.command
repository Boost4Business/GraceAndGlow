#!/bin/bash
# Back-up van Grace and Glow maken op een Mac (dubbelklikken)
cd "$(dirname "$0")" || exit 1
mkdir -p backups
BESTAND="backups/grace-and-glow-$(date +%Y-%m-%d-%H%M).tgz"
if docker compose exec -T app tar czf - -C /data . > "$BESTAND"; then
  echo "Back-up gemaakt: $BESTAND"
  echo "Kopieer deze map regelmatig naar een USB-stick of cloudopslag."
else
  rm -f "$BESTAND"; echo "Back-up mislukt. Draait de app?"
fi
read -r -p "Druk op Enter om te sluiten"
