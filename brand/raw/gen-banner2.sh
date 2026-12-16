cd "$(dirname "$0")"
M="--model mflux-community/flux2-klein-4b-mflux-q4 --base-model flux2-klein-4b --steps 8"
N="cinematic, minimal composition, wide negative space, elegant, highly detailed, no text, no letters, no logo, no numbers"
g(){ [ -f "$1.png" ] || ~/.local/bin/mflux-generate-flux2 $M --seed $2 --width 1536 --height 512 --output "$1.png" --prompt "$3"; }
g b2-profile 81 "Wide panoramic surreal night scene. A colossal white marble face of a classical Greek goddess in side profile, eyes closed in sleep, lying half submerged in perfectly still black water on the right side, her reflection mirrored below. A single thin glowing gold line runs perfectly level across the whole horizon from a setting sun on the far left to a bright full moon, touching her lips. Deep wine red sky fading to black, cream marble, gold light, $N"
g b2-scales 82 "Wide panoramic surreal night seascape. In the center a tall white marble classical balance scale stands on a calm mirror sea, one pan holds a glowing gold full moon, the other pan holds a small white marble sleeping goddess head with closed eyes, perfectly balanced. Gentle waves far behind, deep wine red night sky, cream marble, polished gold accents, $N"
g b2-hands 83 "Wide panoramic surreal night scene. Two enormous white marble hands of a sleeping goddess rise from a calm dark sea, gently cupping a perfectly still pool of golden water, while the open sea around them is stormy with tall waves. A bright gold full moon above reflects in the cupped pool. Deep wine red sky, cream marble, gold light, $N"
echo DONE
