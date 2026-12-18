---
name: id-card-print-sheet
description: Format front and back photos of an ID card (CCCD, citizen ID, ID-1 credit-card size) into a print-ready A4 sheet at true card size, with phone photos normalized to a white background, and print it. Use when asked to crop, format, resize, combine, enhance, or print two ID card images (front + back).
license: MIT
compatibility: Python 3 with OpenCV and numpy; processes images locally, no network required.
metadata:
  version: "1.1.0"
---

# ID Card Print Sheet

Turn two photos of an ID card (front and back — e.g. Vietnamese CCCD, citizen ID, or any
ISO/IEC 7810 ID-1 card) into one print-ready **A4 PDF** with both sides at
**true physical card size, 85.6 × 54 mm**.

Phone photos are often under-exposed, so the card background prints grey. This skill
normalizes each card to a clean white background (CamScanner-style) and keeps colour on
the portrait photo, red stamp, and guilloche patterns. Enhancement is **on by default**.

The skill directory is the folder that contains this `SKILL.md`. The source of truth is
this GitHub repository:

- Folder: https://github.com/nttung997/nttung997.github.io/tree/main/id-card-print-sheet
- `SKILL.md`: https://raw.githubusercontent.com/nttung997/nttung997.github.io/main/id-card-print-sheet/SKILL.md
- Script: https://raw.githubusercontent.com/nttung997/nttung997.github.io/main/id-card-print-sheet/scripts/make_id_sheet.py

## Get the script

Copy the whole `id-card-print-sheet` folder from the repository into the agent skills
directory, keeping `scripts/make_id_sheet.py` beside this file. If only this `SKILL.md`
is present, download the script from the GitHub URL above, or write the full listing in
**Bundled script** to `scripts/make_id_sheet.py`. Do not invent a different enhancement
method.

## Security / privacy rules

- **Process everything locally.** Never upload ID photos to third-party websites or online
  converters. The script only reads local files.
- Do not embed the user's photos, names, or ID numbers into any output other than the
  requested PDF.
- Do not use a binary black/white threshold. That destroys colour on ID cards.

## Dependencies

```bash
python3 -m pip install opencv-python-headless numpy
```

## Pipeline

1. Load the front and back images.
2. If `--auto-crop` is set, detect the card corners and perspective-warp each side to
   85.6 × 54 mm. If the photos are already cropped to the card, skip this flag and the
   script scales each image to that size.
3. Preprocess each card with `enhance_id_card()` unless `--no-enhance` is passed:
   flat-field shadow removal, white-point stretch so a grey background becomes white,
   mild CLAHE on the L channel only, and a mild unsharp mask.
4. Lay the front above the back on a white A4 page at true 1:1 size.
5. Write a single A4 PDF.

Enhancement runs on the card image that will be printed, after any crop or warp, so the
white-point stretch is measured on the card itself.

## Step 1 — Build the sheet

Already-cropped card photos (enhancement on by default):

```bash
python3 "<skill-directory>/scripts/make_id_sheet.py" \
  --front "front.jpg" \
  --back "back.jpg" \
  --out "id_front_back_A4.pdf"
```

Phone photos that still show the table or other background:

```bash
python3 "<skill-directory>/scripts/make_id_sheet.py" \
  --front "front.jpg" \
  --back "back.jpg" \
  --out "id_front_back_A4.pdf" \
  --auto-crop
```

CLI flags:

| Flag | Default | Meaning |
|------|---------|---------|
| `--enhance` | on | Run `enhance_id_card()` on each side |
| `--no-enhance` | off | Skip preprocessing and keep the original tones |
| `--auto-crop` | off | Perspective-crop the card to 85.6:54 when the photo has a background |
| `--front`, `--back` | required | Input photos |
| `--out` | `id_front_back_A4.pdf` | Output PDF |
| `--dpi` | 300 | Raster resolution inside the PDF |

Output: one A4 PDF. The page is 210 × 297 mm. Each card is drawn at 85.6 × 54 mm,
front centered above back, with a thin light-gray cut guide.

## Preprocessing

`enhance_id_card()` is the preprocessing step. It is colour-preserving. Do not replace
it with `cv2.threshold`, adaptive threshold, or any other black/white conversion.

```python
import cv2, numpy as np

def enhance_id_card(img_path):
    img = cv2.imread(img_path)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # 1. Flat-field: estimate background, remove shadows / grey veil
    bg = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, np.ones((51, 51), np.uint8))
    bg = cv2.GaussianBlur(bg, (0, 0), 30).astype(np.float32) / 255.0
    norm = np.clip((img.astype(np.float32) / 255.0) / bg[..., None], 0, 1) * 255.0
    norm = norm.astype(np.uint8)

    # 2. Stretch white-point so grey background -> white (key fix for print)
    lum = cv2.cvtColor(norm, cv2.COLOR_BGR2GRAY)
    lo, hi = np.percentile(lum, (2, 92))
    alpha = 255.0 / max(hi - lo, 1)
    beta = -lo * alpha
    stretched = cv2.convertScaleAbs(norm, alpha=alpha, beta=beta)

    # 3. Mild CLAHE on L channel only; keep color
    lab = cv2.cvtColor(stretched, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8)).apply(l)
    out = cv2.cvtColor(cv2.merge((l, a, b)), cv2.COLOR_LAB2BGR)

    # 4. Mild unsharp mask
    blur = cv2.GaussianBlur(out, (0, 0), 1.0)
    return cv2.addWeighted(out, 1.35, blur, -0.35, 0)
```

The bundled script applies these same steps to the cropped card. Use the script rather
than reimplementing the layout.

## Step 2 — Visually verify BEFORE printing

Open the PDF, or render its page, and check:

- Each card fills its 85.6 × 54 mm frame. Corners are not clipped, and no table edge remains.
- The card background is white or near-white, not grey.
- The portrait, stamp, and fine background patterns are still in colour and readable.
- Front and back are upright. If a side is rotated, rotate that source photo and run again.

If `--auto-crop` grabs the wrong outline, crop the card yourself and rerun without
`--auto-crop`. Never overwrite the user's original photos.

## Step 3 — Print

Tell the user:

**Print at Actual size / 100%. Disable Fit-to-page and Toner-save.**

Fit-to-page shrinks the cards below true size. Toner-save and draft modes make the
background look grey again even after enhancement.

## Notes

- Card size used for layout: 85.6 × 54 mm. ISO/IEC 7810 ID-1 is 85.60 × 53.98 mm; 54 mm
  is the print size this sheet uses.
- At 300 DPI the card raster is 1011 × 638 px and A4 is 2480 × 3508 px. The PDF page
  box is the physical A4 size, so printing at 100% keeps the cards at true size.
- `--no-enhance` is only for photos that are already clean and evenly lit.
- The previous Windows PowerShell scripts are replaced by this local Python pipeline.

## Bundled script

Write this file to `scripts/make_id_sheet.py` when the installer did not include it.

```python
#!/usr/bin/env python3
"""Build a print-ready A4 PDF of an ID card front and back at true card size.

All processing is local. Enhancement keeps colour: no binary black/white threshold.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

CARD_WIDTH_MM = 85.6
CARD_HEIGHT_MM = 54.0
A4_WIDTH_MM = 210.0
A4_HEIGHT_MM = 297.0
MM_TO_PT = 72.0 / 25.4


def enhance_id_card(img_path):
    img = cv2.imread(img_path)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    # 1. Flat-field: estimate background, remove shadows / grey veil
    bg = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, np.ones((51, 51), np.uint8))
    bg = cv2.GaussianBlur(bg, (0, 0), 30).astype(np.float32) / 255.0
    norm = np.clip((img.astype(np.float32) / 255.0) / bg[..., None], 0, 1) * 255.0
    norm = norm.astype(np.uint8)

    # 2. Stretch white-point so grey background -> white (key fix for print)
    lum = cv2.cvtColor(norm, cv2.COLOR_BGR2GRAY)
    lo, hi = np.percentile(lum, (2, 92))
    alpha = 255.0 / max(hi - lo, 1)
    beta = -lo * alpha
    stretched = cv2.convertScaleAbs(norm, alpha=alpha, beta=beta)

    # 3. Mild CLAHE on L channel only; keep color
    lab = cv2.cvtColor(stretched, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8)).apply(l)
    out = cv2.cvtColor(cv2.merge((l, a, b)), cv2.COLOR_LAB2BGR)

    # 4. Mild unsharp mask
    blur = cv2.GaussianBlur(out, (0, 0), 1.0)
    return cv2.addWeighted(out, 1.35, blur, -0.35, 0)


def enhance_bgr(img):
    """Same steps as enhance_id_card(), on an already-decoded BGR image."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)

    bg = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, np.ones((51, 51), np.uint8))
    bg = cv2.GaussianBlur(bg, (0, 0), 30).astype(np.float32) / 255.0
    norm = np.clip((img.astype(np.float32) / 255.0) / np.maximum(bg[..., None], 1e-3), 0, 1) * 255.0
    norm = norm.astype(np.uint8)

    lum = cv2.cvtColor(norm, cv2.COLOR_BGR2GRAY)
    lo, hi = np.percentile(lum, (2, 92))
    alpha = 255.0 / max(hi - lo, 1)
    beta = -lo * alpha
    stretched = cv2.convertScaleAbs(norm, alpha=alpha, beta=beta)

    lab = cv2.cvtColor(stretched, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8)).apply(l)
    out = cv2.cvtColor(cv2.merge((l, a, b)), cv2.COLOR_LAB2BGR)

    blur = cv2.GaussianBlur(out, (0, 0), 1.0)
    return cv2.addWeighted(out, 1.35, blur, -0.35, 0)


def mm_to_px(mm, dpi):
    return int(round(mm * dpi / 25.4))


def load_bgr(path):
    data = np.fromfile(path, dtype=np.uint8)
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit(f"Could not read image: {path}")
    img = apply_exif_orientation(path, img)
    return img


def apply_exif_orientation(path, img):
    """Rotate phone JPEGs that store orientation only in EXIF."""
    try:
        raw = Path(path).read_bytes()
    except OSError:
        return img
    if raw[:2] != b"\xff\xd8":
        return img
    orientation = _jpeg_orientation(raw)
    if orientation == 3:
        return cv2.rotate(img, cv2.ROTATE_180)
    if orientation == 6:
        return cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    if orientation == 8:
        return cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)
    return img


def _jpeg_orientation(data):
    i = 2
    while i + 4 <= len(data):
        if data[i] != 0xFF:
            break
        marker = data[i + 1]
        if marker in (0xD8, 0xD9):
            i += 2
            continue
        if marker == 0xDA:
            break
        seglen = int.from_bytes(data[i + 2 : i + 4], "big")
        if seglen < 2 or i + 2 + seglen > len(data):
            break
        if marker == 0xE1 and data[i + 4 : i + 10] == b"Exif\x00\x00":
            return _exif_orientation(data[i + 10 : i + 2 + seglen])
        i += 2 + seglen
    return 1


def _exif_orientation(tiff):
    if len(tiff) < 8:
        return 1
    endian = tiff[:2]
    if endian == b"II":
        order = "little"
    elif endian == b"MM":
        order = "big"
    else:
        return 1

    def u16(off):
        return int.from_bytes(tiff[off : off + 2], order)

    def u32(off):
        return int.from_bytes(tiff[off : off + 4], order)

    ifd = u32(4)
    if ifd + 2 > len(tiff):
        return 1
    count = u16(ifd)
    for n in range(count):
        entry = ifd + 2 + n * 12
        if entry + 12 > len(tiff):
            break
        if u16(entry) == 0x0112:
            return u16(entry + 8)
    return 1


def order_corners(pts):
    pts = np.asarray(pts, dtype=np.float32)
    summed = pts.sum(axis=1)
    diff = np.diff(pts, axis=1).ravel()
    tl = pts[np.argmin(summed)]
    br = pts[np.argmax(summed)]
    tr = pts[np.argmin(diff)]
    bl = pts[np.argmax(diff)]
    return np.array([tl, tr, br, bl], dtype=np.float32)


def card_quad(img):
    """Find a 4-corner card outline. Returns ordered corners or None."""
    h, w = img.shape[:2]
    scale = 800.0 / max(h, w)
    if scale < 1:
        small = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    else:
        scale = 1.0
        small = img

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(gray, 40, 120)
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    img_area = small.shape[0] * small.shape[1]
    best = None
    best_score = 0.0
    target_aspect = CARD_WIDTH_MM / CARD_HEIGHT_MM

    for contour in contours:
        area = cv2.contourArea(contour)
        if area < 0.12 * img_area or area > 0.98 * img_area:
            continue
        peri = cv2.arcLength(contour, True)
        approx = cv2.approxPolyDP(contour, 0.02 * peri, True)
        if len(approx) != 4 or not cv2.isContourConvex(approx):
            continue
        corners = order_corners(approx.reshape(4, 2))
        width = 0.5 * (
            np.linalg.norm(corners[1] - corners[0]) + np.linalg.norm(corners[2] - corners[3])
        )
        height = 0.5 * (
            np.linalg.norm(corners[3] - corners[0]) + np.linalg.norm(corners[2] - corners[1])
        )
        if height < 1:
            continue
        aspect = width / height
        if aspect < 1:
            aspect = 1.0 / aspect
        aspect_err = abs(aspect - target_aspect) / target_aspect
        if aspect_err > 0.22:
            continue
        score = area * (1.0 - aspect_err)
        if score > best_score:
            best_score = score
            best = corners

    if best is None:
        return None
    return best / scale


def warp_card(img, corners, out_w, out_h):
    corners = order_corners(corners)
    width = 0.5 * (
        np.linalg.norm(corners[1] - corners[0]) + np.linalg.norm(corners[2] - corners[3])
    )
    height = 0.5 * (
        np.linalg.norm(corners[3] - corners[0]) + np.linalg.norm(corners[2] - corners[1])
    )
    # Warp in the quad's own orientation, then rotate a portrait card to landscape.
    if height > width:
        dst_w, dst_h = out_h, out_w
    else:
        dst_w, dst_h = out_w, out_h
    dst = np.array(
        [[0, 0], [dst_w - 1, 0], [dst_w - 1, dst_h - 1], [0, dst_h - 1]],
        dtype=np.float32,
    )
    matrix = cv2.getPerspectiveTransform(corners, dst)
    warped = cv2.warpPerspective(img, matrix, (dst_w, dst_h), flags=cv2.INTER_CUBIC)
    if height > width:
        warped = cv2.rotate(warped, cv2.ROTATE_90_CLOCKWISE)
    return warped


def fit_already_cropped(img, out_w, out_h):
    h, w = img.shape[:2]
    if h > w:
        img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
        h, w = img.shape[:2]
    return cv2.resize(img, (out_w, out_h), interpolation=cv2.INTER_AREA)


def prepare_side(path, auto_crop, enhance, out_w, out_h):
    img = load_bgr(path)
    if auto_crop:
        corners = card_quad(img)
        if corners is None:
            print(
                f"warning: no card outline found in {path}; treating it as already cropped",
                file=sys.stderr,
            )
            img = fit_already_cropped(img, out_w, out_h)
        else:
            img = warp_card(img, corners, out_w, out_h)
    else:
        img = fit_already_cropped(img, out_w, out_h)

    if enhance:
        # Enhance the card itself so the white-point stretch sees the card
        # substrate, not the table around a phone photo.
        img = enhance_bgr(img)
    return img


def compose_a4(front, back, dpi):
    page_w = mm_to_px(A4_WIDTH_MM, dpi)
    page_h = mm_to_px(A4_HEIGHT_MM, dpi)
    card_w = front.shape[1]
    card_h = front.shape[0]
    gap = mm_to_px(12.0, dpi)
    block_h = card_h * 2 + gap
    top = max(mm_to_px(18.0, dpi), (page_h - block_h) // 2)
    left = (page_w - card_w) // 2

    page = np.full((page_h, page_w, 3), 255, dtype=np.uint8)
    page[top : top + card_h, left : left + card_w] = front
    back_top = top + card_h + gap
    page[back_top : back_top + card_h, left : left + card_w] = back

    guide = (190, 190, 190)
    thickness = max(1, dpi // 300)
    cv2.rectangle(page, (left, top), (left + card_w - 1, top + card_h - 1), guide, thickness)
    cv2.rectangle(
        page,
        (left, back_top),
        (left + card_w - 1, back_top + card_h - 1),
        guide,
        thickness,
    )
    return page


def write_a4_pdf(path, page_bgr, jpeg_quality=95):
    ok, encoded = cv2.imencode(".jpg", page_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), jpeg_quality])
    if not ok:
        raise SystemExit("Could not encode the A4 sheet as JPEG for the PDF.")
    jpeg = encoded.tobytes()
    img_h, img_w = page_bgr.shape[:2]
    page_w = A4_WIDTH_MM * MM_TO_PT
    page_h = A4_HEIGHT_MM * MM_TO_PT

    content = (
        f"q {page_w:.4f} 0 0 {page_h:.4f} 0 0 cm /Im0 Do Q\n"
    ).encode("ascii")

    objects = []
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
    objects.append(
        (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_w:.4f} {page_h:.4f}] "
            f"/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"
        ).encode("ascii")
    )
    objects.append(
        (
            f"<< /Type /XObject /Subtype /Image /Width {img_w} /Height {img_h} "
            f"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode "
            f"/Length {len(jpeg)} >>\nstream\n"
        ).encode("ascii")
        + jpeg
        + b"\nendstream"
    )
    objects.append(
        f"<< /Length {len(content)} >>\nstream\n".encode("ascii") + content + b"endstream"
    )

    out = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{index} 0 obj\n".encode("ascii")
        out += obj
        out += b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode("ascii")
    out += b"0000000000 65535 f \n"
    for offset in offsets[1:]:
        out += f"{offset:010d} 00000 n \n".encode("ascii")
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref}\n%%EOF\n"
    ).encode("ascii")
    Path(path).write_bytes(out)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description="Lay out ID-card front and back photos on an A4 PDF at true card size."
    )
    parser.add_argument("--front", required=True, help="Front photo path")
    parser.add_argument("--back", required=True, help="Back photo path")
    parser.add_argument("--out", default="id_front_back_A4.pdf", help="Output PDF path")
    parser.add_argument("--dpi", type=int, default=300, help="Raster resolution inside the PDF")
    enhance = parser.add_mutually_exclusive_group()
    enhance.add_argument(
        "--enhance",
        dest="enhance",
        action="store_true",
        default=True,
        help="Normalize phone photos to a white card background (default)",
    )
    enhance.add_argument(
        "--no-enhance",
        dest="enhance",
        action="store_false",
        help="Skip white-background preprocessing",
    )
    parser.add_argument(
        "--auto-crop",
        action="store_true",
        help="Perspective-crop each photo to 85.6:54 when the card sits on a background",
    )
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if args.dpi < 72:
        raise SystemExit("--dpi must be at least 72")

    out_w = mm_to_px(CARD_WIDTH_MM, args.dpi)
    out_h = mm_to_px(CARD_HEIGHT_MM, args.dpi)
    front = prepare_side(args.front, args.auto_crop, args.enhance, out_w, out_h)
    back = prepare_side(args.back, args.auto_crop, args.enhance, out_w, out_h)
    page = compose_a4(front, back, args.dpi)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    write_a4_pdf(out_path, page)
    print(f"wrote {out_path}")
    print("Print at Actual size / 100%. Disable Fit-to-page and Toner-save.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
```
