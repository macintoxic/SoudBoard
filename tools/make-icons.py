"""Gera os ícones PNG do PWA (site/icons) usando Pillow."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

C1 = np.array([0x7C, 0x5C, 0xFF], dtype=np.float32)
C2 = np.array([0xFF, 0x4D, 0x8D], dtype=np.float32)
SS = 4  # supersampling


def gradient(size: int) -> Image.Image:
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    t = np.clip((x / (size - 1)) * 0.55 + (y / (size - 1)) * 0.45, 0, 1)
    arr = C1[None, None, :] * (1 - t[..., None]) + C2[None, None, :] * t[..., None]
    return Image.fromarray(arr.astype(np.uint8), "RGB").convert("RGBA")


def make_icon(final_size: int, rounded: bool, circle_ratio: float) -> Image.Image:
    size = final_size * SS
    icon = gradient(size)

    if rounded:
        mask = Image.new("L", (size, size), 0)
        radius = int(size * 0.215)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
        icon.putalpha(mask)

    cx, cy = size / 2, size / 2
    r = size * circle_ratio

    # sombra da bolinha
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse(
        [cx - r, cy - r + size * 0.018, cx + r, cy + r + size * 0.018],
        fill=(0, 0, 0, 110),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(size * 0.022))
    icon = Image.alpha_composite(icon, shadow)

    # bolinha clara com leve degradê
    circle_mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(circle_mask).ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)

    ball = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ball_arr = np.zeros((size, size, 4), dtype=np.uint8)
    ys = np.linspace(0, 1, size, dtype=np.float32)[:, None]
    top = np.array([255, 255, 255], dtype=np.float32)
    bottom = np.array([226, 230, 242], dtype=np.float32)
    col = (top[None, :] * (1 - ys) + bottom[None, :] * ys).astype(np.uint8)
    ball_arr[..., :3] = col[:, None, :]
    ball_arr[..., 3] = np.asarray(circle_mask)
    ball = Image.fromarray(ball_arr, "RGBA")
    icon = Image.alpha_composite(icon, ball)

    # brilho superior
    gloss = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    gd.ellipse(
        [cx - r * 0.72, cy - r * 0.86, cx + r * 0.72, cy - r * 0.05],
        fill=(255, 255, 255, 90),
    )
    gloss = gloss.filter(ImageFilter.GaussianBlur(size * 0.02))
    gloss.putalpha(Image.composite(gloss.getchannel("A"), Image.new("L", (size, size), 0), circle_mask))
    icon = Image.alpha_composite(icon, gloss)

    # play
    draw = ImageDraw.Draw(icon)
    dark = (0x14, 0x16, 0x1C, 255)
    tri = [
        (cx - r * 0.22, cy - r * 0.46),
        (cx - r * 0.22, cy + r * 0.46),
        (cx + r * 0.50, cy),
    ]
    draw.polygon(tri, fill=dark)

    icon = icon.resize((final_size, final_size), Image.LANCZOS)
    return icon


def main() -> None:
    make_icon(192, rounded=True, circle_ratio=0.30).save(OUT / "icon-192.png")
    make_icon(512, rounded=True, circle_ratio=0.30).save(OUT / "icon-512.png")
    # maskable: sangra até a borda e mantém o conteúdo na zona segura
    make_icon(512, rounded=False, circle_ratio=0.235).save(OUT / "icon-maskable-512.png")
    # iOS arredonda sozinho, então vai sem cantos transparentes
    make_icon(180, rounded=False, circle_ratio=0.29).convert("RGB").save(OUT / "apple-touch-icon.png")
    print("Ícones gerados em", OUT)


if __name__ == "__main__":
    main()
