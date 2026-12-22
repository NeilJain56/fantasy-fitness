#!/usr/bin/env python3
"""Generate Scrimmage branded iOS, Android, and Play Store graphic assets.

Uses 4x supersampled Pillow rendering of the official broadcast crest:
- Canvas: #121316 (obsidian)
- Shield fill: #1D2025
- Shield border: #CC0000 (broadcast red)
- ECG pulse line: #FFFFFF

Guarantees:
- iOS AppIcon-512@2x.png is strictly 1024x1024 24-bit opaque RGB (no alpha channel).
- Android splash & launcher PNGs match the exact existing dimensions.

Pass --feature-graphic-only to regenerate just the Play feature graphic
(the only asset with the SCRIMMAGE wordmark) without touching icons.
"""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
MOBILE = ROOT / "apps" / "mobile"
ANDROID_RES = MOBILE / "android" / "app" / "src" / "main" / "res"
IOS_ASSETS = MOBILE / "ios" / "App" / "App" / "Assets.xcassets"
STORE_ASSETS = MOBILE / "store-assets"

BG_OBSIDIAN = (18, 19, 22)      # #121316
SHIELD_FILL = (29, 32, 37)      # #1D2025
RED_BORDER = (204, 0, 0)        # #CC0000
WHITE = (255, 255, 255)         # #FFFFFF

# Crest path coordinates in normalized 64x64 space matching apps/web header SVG
SHIELD_PTS = [
    (32.0, 6.0),
    (54.0, 14.0),
    (54.0, 30.0),
    (52.0, 38.0),
    (48.0, 46.0),
    (41.5, 53.0),
    (32.0, 59.0),
    (22.5, 53.0),
    (16.0, 46.0),
    (12.0, 38.0),
    (10.0, 30.0),
    (10.0, 14.0),
]

ECG_PTS = [
    (19.0, 34.0),
    (25.5, 34.0),
    (29.5, 22.0),
    (35.0, 42.0),
    (39.0, 30.0),
    (45.0, 30.0),
]


def draw_crest_on_canvas(
    size_w: int,
    size_h: int,
    crest_px: float,
    *,
    bg: tuple[int, int, int] | tuple[int, int, int, int] = BG_OBSIDIAN,
    transparent: bool = False,
    round_mask: bool = False,
    center_y_offset: float = 0.0,
) -> Image.Image:
    ss = 4
    w, h = size_w * ss, size_h * ss
    mode = "RGBA" if (transparent or round_mask) else "RGB"
    fill_color = (0, 0, 0, 0) if (transparent or round_mask) else bg
    img = Image.new(mode, (w, h), fill_color)
    draw = ImageDraw.Draw(img)

    if round_mask:
        draw.ellipse((0, 0, w - 1, h - 1), fill=(*BG_OBSIDIAN, 255))

    scale = (crest_px * ss) / 64.0
    cx = w / 2.0
    cy = h / 2.0 + center_y_offset * ss
    ox = cx - 32.0 * scale
    oy = cy - 32.0 * scale

    pts = [(ox + x * scale, oy + y * scale) for x, y in SHIELD_PTS]
    stroke_w = max(2, round(3.8 * scale))

    # Draw outer red shield border using thick rounded outline + inner fill
    draw.polygon(pts, fill=RED_BORDER if not (transparent or round_mask) else (*RED_BORDER, 255))
    inner_pts = []
    for x, y in SHIELD_PTS:
        dx, dy = x - 32.0, y - 32.5
        shrink = 0.84
        inner_pts.append((ox + (32.0 + dx * shrink) * scale, oy + (32.5 + dy * shrink) * scale))
    draw.polygon(inner_pts, fill=SHIELD_FILL if not (transparent or round_mask) else (*SHIELD_FILL, 255))

    # Draw crisp white ECG pulse with round joints
    ecg = [(ox + x * scale, oy + y * scale) for x, y in ECG_PTS]
    ecg_w = max(2, round(3.6 * scale))
    ecg_color = WHITE if not (transparent or round_mask) else (*WHITE, 255)
    draw.line(ecg, fill=ecg_color, width=ecg_w, joint="curve")
    r = ecg_w / 2.0
    for px, py in ecg:
        draw.ellipse((px - r, py - r, px + r, py + r), fill=ecg_color)

    out = img.resize((size_w, size_h), Image.Resampling.LANCZOS)
    return out


def save_rgb_png(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    rgb = img.convert("RGB")
    rgb.save(path, format="PNG", optimize=True)


def save_rgba_png(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.convert("RGBA").save(path, format="PNG", optimize=True)


def write_android_vectors() -> None:
    bg_xml = ANDROID_RES / "values" / "ic_launcher_background.xml"
    bg_xml.parent.mkdir(parents=True, exist_ok=True)
    bg_xml.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<resources>\n"
        '    <color name="ic_launcher_background">#121316</color>\n'
        "</resources>\n",
        encoding="utf-8",
    )

    bg_drawable = ANDROID_RES / "drawable" / "ic_launcher_background.xml"
    bg_drawable.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    android:width="108dp"\n'
        '    android:height="108dp"\n'
        '    android:viewportWidth="108"\n'
        '    android:viewportHeight="108">\n'
        '    <path android:fillColor="#121316" android:pathData="M0,0h108v108h-108z" />\n'
        "</vector>\n",
        encoding="utf-8",
    )

    fg_drawable = ANDROID_RES / "drawable-v24" / "ic_launcher_foreground.xml"
    fg_drawable.parent.mkdir(parents=True, exist_ok=True)
    fg_drawable.write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    android:width="108dp"\n'
        '    android:height="108dp"\n'
        '    android:viewportWidth="108"\n'
        '    android:viewportHeight="108">\n'
        '    <group android:translateX="22" android:translateY="22">\n'
        '        <path\n'
        '            android:fillColor="#1D2025"\n'
        '            android:strokeColor="#CC0000"\n'
        '            android:strokeWidth="3.5"\n'
        '            android:pathData="M32,6L54,14V30C54,44.2 44.6,54.4 32,59C19.4,54.4 10,44.2 10,30V14L32,6Z" />\n'
        '        <path\n'
        '            android:fillColor="#00000000"\n'
        '            android:strokeColor="#FFFFFF"\n'
        '            android:strokeWidth="3.5"\n'
        '            android:strokeLineCap="round"\n'
        '            android:strokeLineJoin="round"\n'
        '            android:pathData="M19,34H25.5L29.5,22L35,42L39,30H45" />\n'
        "    </group>\n"
        "</vector>\n",
        encoding="utf-8",
    )


def generate_feature_graphic() -> None:
    w, h = 1024, 500
    ss = 2
    img = Image.new("RGB", (w * ss, h * ss), BG_OBSIDIAN)
    draw = ImageDraw.Draw(img)

    # Broadcast red top accent stripe
    draw.rectangle((0, 0, w * ss, 14 * ss), fill=RED_BORDER)

    # Left crest
    crest = draw_crest_on_canvas(260 * ss, 260 * ss, 230 * ss, bg=BG_OBSIDIAN)
    img.paste(crest, (90 * ss, 120 * ss))

    # Crisp typography (system DejaVu Sans Bold fallback)
    font_candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",  # macOS
    ]
    font_path = next((p for p in font_candidates if Path(p).exists()), None)
    if font_path:
        title_font = ImageFont.truetype(font_path, 70 * ss)
        sub_font = ImageFont.truetype(font_path, 26 * ss)
        tag_font = ImageFont.truetype(font_path, 20 * ss)
    else:
        title_font = ImageFont.load_default()
        sub_font = ImageFont.load_default()
        tag_font = ImageFont.load_default()

    tx = 390 * ss
    # Single-line wordmark, vertically centered in the block the old
    # two-line "FANTASY / FITNESS" title used to occupy (y 148-294).
    draw.text((tx, 186 * ss), "SCRIMMAGE", fill=WHITE, font=title_font)
    draw.rectangle((tx, 314 * ss, tx + 88 * ss, 322 * ss), fill=RED_BORDER)
    draw.text(
        (tx, 338 * ss),
        "Weekly head-to-head watch leagues",
        fill=(210, 214, 220),
        font=sub_font,
    )
    draw.text(
        (tx, 382 * ss),
        "APPLE WATCH  ·  GARMIN  ·  PIXEL WATCH  ·  WHOOP",
        fill=(148, 156, 168),
        font=tag_font,
    )

    out = img.resize((w, h), Image.Resampling.LANCZOS)
    save_rgb_png(out, STORE_ASSETS / "play-feature-graphic-1024x500.png")


def main() -> None:
    # 1. iOS App Icon (MUST be 1024x1024 opaque RGB — zero alpha channel)
    ios_icon_path = IOS_ASSETS / "AppIcon.appiconset" / "AppIcon-512@2x.png"
    ios_icon = draw_crest_on_canvas(1024, 1024, 780, bg=BG_OBSIDIAN)
    save_rgb_png(ios_icon, ios_icon_path)
    verify = Image.open(ios_icon_path)
    assert verify.size == (1024, 1024) and verify.mode == "RGB", (verify.size, verify.mode)

    # 2. iOS Splash Screens
    ios_splash = draw_crest_on_canvas(2732, 2732, 540, bg=BG_OBSIDIAN)
    for name in ("splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"):
        save_rgb_png(ios_splash, IOS_ASSETS / "Splash.imageset" / name)

    # 3. Android Launcher Icons (preserving exact density sizes)
    android_sizes = {
        "mipmap-mdpi": (48, 108),
        "mipmap-hdpi": (72, 162),
        "mipmap-xhdpi": (96, 216),
        "mipmap-xxhdpi": (144, 324),
        "mipmap-xxxhdpi": (192, 432),
    }
    for folder, (sq_size, fg_size) in android_sizes.items():
        sq = draw_crest_on_canvas(sq_size, sq_size, sq_size * 0.78, bg=BG_OBSIDIAN)
        save_rgb_png(sq, ANDROID_RES / folder / "ic_launcher.png")

        rnd = draw_crest_on_canvas(sq_size, sq_size, sq_size * 0.72, round_mask=True)
        save_rgba_png(rnd, ANDROID_RES / folder / "ic_launcher_round.png")

        fg = draw_crest_on_canvas(fg_size, fg_size, fg_size * 0.56, transparent=True)
        save_rgba_png(fg, ANDROID_RES / folder / "ic_launcher_foreground.png")

    write_android_vectors()

    # 4. Android Splash Screens (replace in-place matching existing dimensions)
    for splash_path in sorted(ANDROID_RES.glob("drawable*/splash.png")):
        with Image.open(splash_path) as existing:
            sw, sh = existing.size
        crest_size = min(sw, sh) * 0.36
        splash_img = draw_crest_on_canvas(sw, sh, crest_size, bg=BG_OBSIDIAN)
        save_rgb_png(splash_img, splash_path)

    # 5. Play Store Console graphics
    play_icon = draw_crest_on_canvas(512, 512, 390, bg=BG_OBSIDIAN)
    save_rgb_png(play_icon, STORE_ASSETS / "play-store-icon-512x512.png")
    generate_feature_graphic()

    print("Generated all Scrimmage branded mobile assets successfully.")


if __name__ == "__main__":
    import sys

    if "--feature-graphic-only" in sys.argv:
        # Regenerate only the Play feature graphic (the one asset with text),
        # leaving icons and splash screens untouched.
        generate_feature_graphic()
        print("Generated Play feature graphic only.")
    else:
        main()
