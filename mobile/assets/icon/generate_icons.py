"""Regenerates the launcher-icon and splash source images.

The PNGs in this folder are build inputs, not hand-drawn artwork, so they live
here as generated output with this script as their source. Run it from the
project root, then re-run both generators:

    python3 assets/icon/generate_icons.py
    dart run flutter_launcher_icons
    dart run flutter_native_splash:create

Source: `assets/brand/gz-logo.png`, the "GZ" wordmark with the India map
illustration tucked into the black `G` and a gold-gradient `Z`.

The mark is drawn for a light ground: its `G` and the map are black ink. On
the old brand-black icon the `G` vanished (client, 5 Dec 2026: "it looks bad,
not properly aligned"). So the icon follows the phone's theme:

- light: the mark as designed on the app's stone page colour;
- dark: the black ink turned to the app's light text colour on brand black,
  the gold `Z` kept (Android `-night` resources, iOS 18 dark icon);
- themed: a one-colour silhouette of the ink (Android 13+ themed icons, iOS
  18 tinted icon), with the map's detail kept as holes.

The mark is centred on its own outline (the source has uneven margins) and
sized so its corners sit inside Android's adaptive-icon safe circle.

Requires Pillow.
"""

from pathlib import Path

from PIL import Image

STONE = (243, 239, 233)  # AppColors.lightBackground
BLACK = (11, 10, 8)  # AppColors.darkBackground
CREAM = (241, 236, 224)  # dark-mode text
SIZE = 1024
SOURCE = "assets/brand/gz-logo.png"
RES = Path("android/app/src/main/res")
# Adaptive icon layers are 108dp; mdpi is 1px per dp.
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def _ink(r: int, g: int, b: int) -> float | None:
    """How much a grey pixel is ink (black 1 → white 0), or None for gold."""
    hi, lo = max(r, g, b), min(r, g, b)
    # Gold is bright and saturated; near-black with a warm cast is still ink.
    if hi >= 90 and (hi - lo) / hi >= 0.3:
        return None
    return 1 - (0.299 * r + 0.587 * g + 0.114 * b) / 255


def mark(variant: str, box=None) -> Image.Image:
    """The logo cropped to its own outline, in one of three variants:
    "light" as designed, "dark" with the grey ink turned cream, "mono" a white
    silhouette of everything that is ink or gold."""
    source = Image.open(SOURCE).convert("RGBA")
    px = source.load()
    w, h = source.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            # The supplied PNG carries faint anti-aliasing (alpha 1-23) from
            # its old white ground; it shows as a halo on anything dark.
            if a < 24:
                px[x, y] = (0, 0, 0, 0)
                continue
            if variant == "light":
                continue
            ink = _ink(r, g, b)
            if variant == "dark":
                if ink is not None:
                    px[x, y] = (*CREAM, round(a * ink))
            else:  # mono
                px[x, y] = (255, 255, 255, a if ink is None else round(a * ink))
    # Light keeps the source's faint off-white specks, which would widen its
    # outline; every variant is cropped to the ink's outline instead.
    return source.crop(box or source.getchannel("A").getbbox())


def _ink_box():
    """The outline of the mark's ink and gold, ignoring faint specks."""
    full = mark("mono", (0, 0, *Image.open(SOURCE).size))
    alpha = full.getchannel("A").point(lambda v: 255 if v >= 64 else 0)
    return alpha.getbbox()


def on_canvas(logo: Image.Image, width_ratio: float, ground=None, size: int = SIZE) -> Image.Image:
    """[logo] centred on a square canvas, its width [width_ratio] of the side."""
    scale = size * width_ratio / logo.width
    sized = logo.resize((round(logo.width * scale), round(logo.height * scale)), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (*ground, 255) if ground else (0, 0, 0, 0))
    canvas.alpha_composite(sized, ((size - sized.width) // 2, (size - sized.height) // 2))
    return canvas


# The adaptive safe zone is a 66dp circle in a 108dp layer (0.61 of it). The
# mark is about square, so 0.44 of the width keeps its corners inside it.
ADAPTIVE = 0.44


def main() -> None:
    box = _ink_box()
    light, dark, mono = mark("light", box), mark("dark", box), mark("mono", box)

    # Square icon (older Android, iOS): iOS rounds the corners and nothing
    # else, so the mark can be larger.
    on_canvas(light, 0.62, STONE).save("assets/icon/app_icon.png")
    # iOS 18 dark icon: transparent, the system draws its own dark ground.
    on_canvas(dark, 0.62).save("assets/icon/app_icon_ios_dark.png")
    # iOS 18 tinted icon: greyscale on black, the system tints it.
    on_canvas(mono, 0.62, (0, 0, 0)).save("assets/icon/app_icon_ios_tinted.png")

    # Adaptive layers. flutter_launcher_icons writes the light (default) ones
    # with no extra inset; the night foreground goes straight into the
    # `drawable-night-*` folders, which it does not manage.
    on_canvas(light, ADAPTIVE).save("assets/icon/app_icon_foreground.png")
    on_canvas(mono, ADAPTIVE).save("assets/icon/app_icon_monochrome.png")
    night = on_canvas(dark, ADAPTIVE)
    for density, k in DENSITIES.items():
        folder = RES / f"drawable-night-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        side = round(108 * k)
        night.resize((side, side), Image.LANCZOS).save(folder / "ic_launcher_foreground.png")

    # Splash, on brand black: the dark mark, so the G shows. Android 12+ masks
    # the splash icon to a 192dp circle in a 288dp box, hence its tighter crop.
    on_canvas(dark, 0.5).save("assets/icon/splash.png")
    on_canvas(dark, 0.44).save("assets/icon/splash_android12.png")


if __name__ == "__main__":
    main()
