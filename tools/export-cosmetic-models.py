"""Exports the real cosmetic models for site/cosmetics/ so the builder page draws the same cubes and
texels the game does, instead of an approximation.

    PYTHONPATH=<mc_plugins_tag>/server/resourcepacks python tools/export-cosmetic-models.py [samurai_chestplate.py dir]

Writes into site/cosmetics/models/:
    samurai-kabuto.json                 the helmet's cuboids (head-pivot frame, y down, front is -z),
                                        each tagged with a material name the page tints from the spec
    samurai-chestplate-<variant>.png    the worn armor sheet as a material map: R = material index * 32 (spaced so
                                        a browser that fuzzes canvas reads still decodes it),
                                        G = brightness in percent, A = painted. The page recolours it.
    materials.json                      index -> material name, shared by both

The generators (samurai_kabuto.py, samurai_chestplate.py) live in the plugin repo; this only reads
their part lists and painters.
"""

import json
import sys
from pathlib import Path

from PIL import Image

if len(sys.argv) > 1:
    sys.path.insert(0, sys.argv[1])

import samurai_chestplate as sc  # noqa: E402
import samurai_kabuto as sk  # noqa: E402
from dragonscale_armor import HUMANOID_MASK  # noqa: E402

OUT = Path(__file__).resolve().parent.parent / "site" / "cosmetics" / "models"
MATERIALS = list(sk.MATERIALS) + ["dark_seam"]


def r(v):
    return round(v, 4)


def kabuto():
    parts = []
    for p in sk.parts():
        e = {"f": [r(v) for v in p["from"]], "t": [r(v) for v in p["to"]], "m": p["mat"]}
        if p["rot"]:
            o, rot = p["rot"]
            e["r"] = {"o": [r(v) for v in o], "a": [r(v) for v in rot]}
        parts.append(e)
    return {"kind": "head", "parts": parts}


def chest(variant):
    img = Image.new("RGBA", (64, 32), (0, 0, 0, 0))
    painters = (
        (sc.BODY_FACES, {"front": sc.body_front, "back": sc.body_back, "right": sc.body_side, "left": sc.body_side}),
        (sc.ARM_FACES, {"top": sc.arm_cap}),
    )
    for faces, painter in painters:
        for face, (x0, y0, w, h) in faces.items():
            fn = painter.get(face) or (lambda v, x, y, face=face: sc.arm_face(v, face, x, y))
            for y in range(h):
                for x in range(w):
                    if HUMANOID_MASK[y0 + y][x0 + x] != "#":
                        continue
                    name = fn(variant, x, y)
                    sx, sy = x0 + x, y0 + y
                    if name == "dark_seam":
                        f = 1.0  # the page's seam colour is the displayed colour; its default is half of main
                    else:
                        f = (1.0, 0.95, 1.05, 0.98)[(sx * 7 + sy * 13 + sx * sy) % 4]
                        if name == "cord" and (sx + sy) % 3 == 0:
                            f *= 1.25
                    img.putpixel((sx, sy), (MATERIALS.index(name) * 32, round(f * 100), 0, 255))
    return img


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "samurai-kabuto.json").write_text(json.dumps(kabuto(), separators=(",", ":")), encoding="utf-8")
    (OUT / "materials.json").write_text(json.dumps(MATERIALS), encoding="utf-8")
    for variant in sc.VARIANTS:
        chest(variant).save(OUT / f"samurai-chestplate-{variant}.png")
    print("wrote", sorted(p.name for p in OUT.iterdir()))


if __name__ == "__main__":
    main()
