# raw FLUX renders -> site images (maroon/cream halftone, same treatment as the hero)
cd "$(dirname "$0")"
for n in hero clock scope scales trade tide; do python3 halftone.py raw/$n.png ../web/img/$n.jpg 5 1.1; done
for n in bollard hand; do python3 halftone.py raw/$n.png ../web/img/$n.jpg 5 1.0 light; done
python3 -c "
from PIL import Image
im=Image.open('raw/hero.png').convert('L'); im.resize((768,int(768*im.height/im.width)),Image.LANCZOS).save('../web/img/bust.png')"
