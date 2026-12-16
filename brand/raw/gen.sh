cd "$(dirname "$0")"
M="--model mflux-community/flux2-klein-4b-mflux-q4 --base-model flux2-klein-4b --steps 6"
S="white carrara marble sculpture, isolated on a plain pure black background, museum studio lighting from the upper left, black and white photograph, sharp detail, high contrast"
g(){ [ -f "$1.png" ] || ~/.local/bin/mflux-generate-flux2 $M --seed $2 --width $3 --height $4 --output "$1.png" --prompt "$5, $S" ; }
g hero 21 1024 1152 "Classical marble sculpture of a large ship anchor standing upright, heavy chain links coiled around its shank, ornate carved crown and flukes, frontal view, centered"
g clock 22 1024 1024 "Carved marble astronomical clock dial with roman numerals, a sun and a crescent moon on the hands, ornate relief, frontal view"
g scope 23 1024 1024 "Greek marble statue of a sailor looking through a long spyglass toward the horizon, upper body, side view"
g scales 24 1024 1024 "Marble balance scale with two pans, one pan holding a stack of coins and the other holding a rolled share certificate, perfectly level"
g trade 25 1024 1024 "Two marble hands reaching from left and right exchanging a single coin above a stone tablet, close-up"
g tide 36 1024 1024 "Carved marble tide gauge pillar with plain horizontal engraved tick lines only, no numbers, no letters, no text, stylized waves carved at its base, a small anchor relief near the top"
g bollard 27 896 1024 "A marble harbor bollard with a thick braided rope tied around it in a figure eight knot, slightly from below"
g hand 38 1152 896 "A marble sculpture of a strong human hand and forearm reaching in from the right, gripping the ring of a large ship anchor that hangs below it, the anchor as big as the forearm, side view"
echo DONE
