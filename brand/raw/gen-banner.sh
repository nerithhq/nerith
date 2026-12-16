cd "$(dirname "$0")"
M="--model mflux-community/flux2-klein-4b-mflux-q4 --base-model flux2-klein-4b --steps 8"
P="Wide panoramic surreal fine art scene at night. A colossal white carrara marble sea goddess lies asleep on her side along the horizon, eyes gently closed, serene classical Greek face, her long marble hair dissolving into ocean waves. From her relaxed open hand a single thin glowing gold thread rises taut up to a small bright gold moon high in the sky, like an anchor line. Beneath her the harbor water is perfectly still and mirror calm, while beyond her the open sea is restless with tall waves. Deep wine red and dark burgundy sky, cream marble, polished gold accents, cinematic, minimal composition, lots of negative space, elegant, highly detailed, no text, no letters, no logo"
for s in 71 72 73; do [ -f banner-$s.png ] || ~/.local/bin/mflux-generate-flux2 $M --seed $s --width 1536 --height 512 --output banner-$s.png --prompt "$P"; done
echo DONE
