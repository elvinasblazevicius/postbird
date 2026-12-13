"""Builds public/flag-band.svg: the footer's 12 flags side by side in one file (one request instead of 12).
Each flag is a 4:3 copy of public/flags/<code>.svg with its ids prefixed, so they can't clash.
preserveAspectRatio="none" on the outer svg: the footer stretches this image to 12 flag boxes whose shape is
not exactly 4:3, and the default ("meet") would centre it with a gap, sliding every flag sideways.
Run after changing BAND in src/components/site-footer.tsx: python3 scripts/build-flag-band.py"""
import re, pathlib
BAND = ["ke", "ch", "us", "et", "th", "br", "jo", "sn", "in", "at", "co", "ph"]
W, H = 640, 480
parts = []
for i, code in enumerate(BAND):
    src = pathlib.Path(f"public/flags/{code}.svg").read_text()
    m = re.search(r"<svg([^>]*)>(.*)</svg>", src, re.S)
    attrs, body = m.group(1), m.group(2)
    vb = re.search(r'viewBox="([^"]+)"', attrs).group(1)
    p = f"f{i}-"
    body = re.sub(r'id="([^"]+)"', lambda mm: f'id="{p}{mm.group(1)}"', body)
    body = re.sub(r'url\(#([^)]+)\)', lambda mm: f'url(#{p}{mm.group(1)})', body)
    body = re.sub(r'href="#([^"]+)"', lambda mm: f'href="#{p}{mm.group(1)}"', body)
    parts.append(f'<svg x="{i * W}" y="0" width="{W}" height="{H}" viewBox="{vb}" preserveAspectRatio="none">{body}</svg>')
out = f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 {W * len(BAND)} {H}" width="{W * len(BAND)}" height="{H}" preserveAspectRatio="none">' + "".join(parts) + "</svg>\n"
pathlib.Path("public/flag-band.svg").write_text(out)
print(len(out), "bytes")
