"""
Chroma-key green screen removal + edge despill for the uploaded wedding couple portrait.
Produces a clean RGBA PNG texture (max 1024px) saved to public/textures/couple-cutout.png
and a preview verification composite in the brain scratch folder.
"""

import os
import numpy as np
from PIL import Image
import cv2

SRC_PATH = r"C:\Users\91797\.gemini\antigravity\brain\535197ee-6a6f-4695-9a0a-fd4264063f1c\.user_uploaded\media_1796981107851_9846faae.jpg"
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
OUT_DIR = os.path.join(PROJECT_ROOT, "public", "textures")
OUT_PATH_WEBP = os.path.join(OUT_DIR, "couple-cutout.webp")
PREVIEW_PATH = r"C:\Users\91797\.gemini\antigravity\brain\535197ee-6a6f-4695-9a0a-fd4264063f1c\scratch\couple_cutout_preview.png"


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def chroma_key_couple():
    img = Image.open(SRC_PATH).convert("RGB")
    w0, h0 = img.size
    print(f"Source image size: {w0}x{h0}")

    rgb = np.asarray(img, dtype=np.float32) / 255.0
    r = rgb[:, :, 0]
    g = rgb[:, :, 1]
    b = rgb[:, :, 2]

    max_rb = np.maximum(r, b)
    # Primary green-screen excess score
    green_excess = g - max_rb

    # Compute HSV saturation to protect neutral whites/highlights
    cmax = np.maximum(g, max_rb)
    cmin = np.minimum(g, np.minimum(r, b))
    sat = np.where(cmax > 1e-4, (cmax - cmin) / np.maximum(cmax, 1e-4), 0.0)

    # Background likelihood: strong green excess + significant chroma saturation
    # Note: bride's dress is dusty steel-blue (b >= g) and groom's suit is warm ivory (r >= g),
    # so green_excess is <= 0 on both outfits!
    bg_score = green_excess * smoothstep(0.16, 0.42, sat)
    # Tighter curve cleanly opens sheer tulle mesh & hair edges without green haze
    alpha = 1.0 - smoothstep(0.022, 0.165, bg_score)

    alpha_u8 = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
    alpha_u8 = cv2.medianBlur(alpha_u8, 3)

    # Slight feather (0.6px Gaussian) on alpha edge for smooth anti-aliased WebGL cutout
    alpha_smooth = cv2.GaussianBlur(alpha_u8.astype(np.float32) / 255.0, (0, 0), 0.6)
    alpha_final = np.where(alpha_smooth < 0.03, 0.0, np.where(alpha_smooth > 0.96, 1.0, alpha_smooth))

    # Full green spill suppression on any pixel where G > max(R, B)
    # Protects warm ivory (R >= G) and steel-blue (B >= G) completely while purging green bounce on sheer veil!
    spill = np.maximum(0.0, g - max_rb)
    g_despilled = np.where(g > max_rb, max_rb * 0.97 + 0.005, g)

    out_r = r.copy()
    out_g = g_despilled.copy()
    out_b = b.copy()

    edge_mask = (alpha_final > 0.03) & (alpha_final < 0.98)
    out_b = np.where(edge_mask & (spill > 0.01), np.clip(out_b + spill * 0.22, 0.0, 1.0), out_b)
    out_r = np.where(edge_mask & (spill > 0.01), np.clip(out_r + spill * 0.10, 0.0, 1.0), out_r)

    # Zero out RGB in fully transparent background for crisp bilinear filtering & smaller PNG
    solid_mask = alpha_final > 0.02
    out_r = np.where(solid_mask, out_r, 0.0)
    out_g = np.where(solid_mask, out_g, 0.0)
    out_b = np.where(solid_mask, out_b, 0.0)

    rgba = np.stack([
        np.clip(out_r * 255.0, 0, 255).astype(np.uint8),
        np.clip(out_g * 255.0, 0, 255).astype(np.uint8),
        np.clip(out_b * 255.0, 0, 255).astype(np.uint8),
        np.clip(alpha_final * 255.0, 0, 255).astype(np.uint8),
    ], axis=-1)

    # Tightly crop horizontal/top transparent padding while keeping bottom edge flush!
    ys, xs = np.where(rgba[:, :, 3] > 8)
    x_min, x_max = int(xs.min()), int(xs.max()) + 1
    y_min, y_max = int(ys.min()), int(ys.max()) + 1
    # Small 6px padding on left/right/top so anti-aliased edge never clips; keep bottom tight
    x0 = max(0, x_min - 6)
    y0 = max(0, y_min - 6)
    x1 = min(w0, x_max + 6)
    y1 = y_max  # bottom edge flush with card top!
    cropped = Image.fromarray(rgba[y0:y1, x0:x1], mode="RGBA")

    # Resize to max 1024px height for fast mobile WebGL texture upload
    cw, ch = cropped.size
    max_dim = 1024
    if max(cw, ch) > max_dim:
        scale = max_dim / max(cw, ch)
        new_size = (max(1, round(cw * scale)), max(1, round(ch * scale)))
        cropped = cropped.resize(new_size, Image.Resampling.LANCZOS)

    os.makedirs(OUT_DIR, exist_ok=True)
    cropped.save(OUT_PATH_WEBP, format="WEBP", quality=92, method=6)
    size_kb = os.path.getsize(OUT_PATH_WEBP) / 1024.0
    print(f"Saved chroma-keyed cutout: {OUT_PATH_WEBP} ({cropped.size[0]}x{cropped.size[1]}, {size_kb:.1f} KB)")

    # Generate dark-maroon + checkerboard preview composite to inspect edges cleanly
    pw, ph = cropped.size
    bg = Image.new("RGBA", (pw, ph), (62, 6, 20, 255))
    # Subtle checkerboard on left half, dark maroon on right half
    bg_arr = np.asarray(bg, dtype=np.uint8).copy()
    tile = 24
    yy, xx = np.mgrid[0:ph, 0:pw]
    checker = ((xx // tile) + (yy // tile)) % 2 == 0
    left_half = xx < (pw // 2)
    bg_arr[left_half & checker] = [210, 210, 215, 255]
    bg_arr[left_half & (~checker)] = [155, 155, 165, 255]
    preview = Image.alpha_composite(Image.fromarray(bg_arr, mode="RGBA"), cropped)
    os.makedirs(os.path.dirname(PREVIEW_PATH), exist_ok=True)
    preview.save(PREVIEW_PATH)
    print(f"Saved preview composite: {PREVIEW_PATH}")


if __name__ == "__main__":
    chroma_key_couple()
