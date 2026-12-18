# id-card-print-sheet

Agent skill that turns front and back photos of an ID card into one print-ready A4 PDF.
Both sides are placed at true ID-1 size (85.6 × 54 mm). Phone photos are enhanced by
default so the card background prints white instead of grey. Colour on the portrait,
stamp, and guilloche patterns is kept. Nothing is sent to a network service.

The skill lives in this GitHub repository:

https://github.com/nttung997/nttung997.github.io/tree/main/id-card-print-sheet

Copy that folder into the agent skills directory. `SKILL.md` and `scripts/make_id_sheet.py`
must stay together.

## Requirements

- Python 3
- `opencv-python` (or `opencv-python-headless`) and `numpy`

```bash
python3 -m pip install opencv-python-headless numpy
```

## Usage

```bash
python3 scripts/make_id_sheet.py \
  --front front.jpg \
  --back back.jpg \
  --out id_front_back_A4.pdf
```

Enhancement is on by default. Pass `--no-enhance` to skip it. Pass `--auto-crop` when
the photo still shows the table or other background around the card.

Print the PDF at **Actual size / 100%**. Disable Fit-to-page and Toner-save.

## License

MIT — see [LICENSE](LICENSE).
