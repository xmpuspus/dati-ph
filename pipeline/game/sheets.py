"""Build contact sheets of the cut scenes, so that a person can look at each one."""

import json
import sys

from align import WORK
from PIL import Image, ImageDraw, ImageFont
from render import tone

COLS, ROWS, CW, CH = 4, 5, 340, 255


def main():
    names = sys.argv[1:] or sorted(p.stem for p in (WORK / "cut").glob("*.png"))
    font = ImageFont.load_default(14)
    for page, start in enumerate(range(0, len(names), COLS * ROWS), 1):
        sheet = Image.new("L", (COLS * CW, ROWS * CH), 255)
        draw = ImageDraw.Draw(sheet)
        for i, name in enumerate(names[start : start + COLS * ROWS]):
            x, y = (i % COLS) * CW, (i // COLS) * CH
            sheet.paste(tone(Image.open(WORK / "cut" / f"{name}.png")).resize((CW - 4, CH - 4)), (x, y))
            fit = json.loads((WORK / "fit" / f"{name}.json").read_text())
            draw.rectangle([x, y, x + 200, y + 17], fill=0)
            draw.text((x + 3, y + 1), f"{name} {fit['error_m']:.0f}m", fill=255, font=font)
        sheet.save(WORK / f"sheet{page:02d}.jpg", quality=62)
        print(page, (WORK / f"sheet{page:02d}.jpg").stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
