# Draws the 193 Flags logo (concept 43; see src/components/brand-mark.tsx): python3 scripts/build-logo.py
# writes public/logo.svg and src/app/icon.svg, and exports the PNG icons from the tab icon's drawing
# (public/email-logo.png, icon-192.png, icon-512.png, icon-maskable-512.png and src/app/apple-icon.png;
# needs rsvg-convert, from librsvg). After a change to the drawing, raise the email logo's ?v= number in
# src/lib/email-templates.ts so mail programs fetch the new picture.
# Colours of option B (chosen 16 December 2026): bright sky blue and coral on navy poles; the third flag stays the
# site's one gold (--gold, tests/card-facts.test.ts). The names below keep their old roles (first, second, third flag).
INK="#0B1F3A"; TEAL="#0A9EF7"; BLUE="#F96A62"; GOLD="#E8A825"
DARK={"ink":"#F2F4F8","teal":"#4DB8FF","blue":"#FF8A82","gold":"#F2BC4A"}
BOTTOM=58.5
def flag(x0,y0,w,h,a,wave=True):
    x1=x0+w
    if not wave:
        return f"M{x0:.2f} {y0:.2f}H{x1:.2f}V{y0+h:.2f}H{x0:.2f}Z"
    c1,c2=x0+w/3,x0+2*w/3
    return (f"M{x0:.2f} {y0:.2f}C{c1:.2f} {y0-a:.2f} {c2:.2f} {y0+a:.2f} {x1:.2f} {y0:.2f}"
            f"V{y0+h:.2f}C{c2:.2f} {y0+h+a:.2f} {c1:.2f} {y0+h-a:.2f} {x0:.2f} {y0+h:.2f}Z")
def mark(pw, fw, fh, a, wave, tops, xs, bottom=BOTTOM, pole=None, round_=1.1):
    # Each flag starts behind its pole and is drawn with a thin stroke of its own colour and round joins, so its
    # corners are softly rounded; the poles go on top. `pole` overrides the poles' colour (white on the navy icons).
    cols=[TEAL,BLUE,GOLD]; names=["t","b","g"]; out=[]
    for i,(x,top) in enumerate(zip(xs,tops)):
        out.append(f'<path class="{names[i]}" d="{flag(x,top+round_/2+(0.75 if wave and a>1.5 else 0.4),fw+pw/2,fh,a,wave)}" fill="{cols[i]}" stroke="{cols[i]}" stroke-width="{round_:.2f}" stroke-linejoin="round"/>')
    for x,top in zip(xs,tops):
        out.append(f'<rect class="p" x="{x-pw/2:.2f}" y="{top:.2f}" width="{pw:.2f}" height="{bottom-top:.2f}" rx="{pw*0.3:.2f}" fill="{pole or INK}"/>')
    return "".join(out)
# Refined 17 December 2026 (owner: "improve the current logo"): sturdier poles, bigger flags with a deeper wave,
# and a steeper rise (1 : 1.3 : 1.6), so the three flags read as one compact mark beside the wordmark.
LOGO_FW=12.0
xs=[5.0,23.6,42.2]
H=32.0; tops=[BOTTOM-H, BOTTOM-H*1.3, BOTTOM-H*1.6]
# Pole widths: 5.3 (logo) and 7 (tab icon) units of 64 since the 17 December 2026 refinement; the first drawing's
# 3.6 and 5.2 looked thin beside the bold wordmark at 40px and faint at 32px in emails.
LOGO_POLE=5.3; ICON_POLE=7.0
logo=mark(LOGO_POLE,LOGO_FW,13.2,2.4,True,tops,xs)
# favicon: flatter flags, thicker poles, shorter poles, bigger flags
# centred in the square: 4 units higher and 1.4 to the right of the logo's baseline
FB=56.5; fxs=[5.4,24.6,43.8]; Hf=28.0; ftops=[FB-Hf, FB-Hf*1.3, FB-Hf*1.6]
FW=11.4
fav=mark(ICON_POLE,FW,14.0,1.2,True,ftops,fxs,FB)
dark_css="@media (prefers-color-scheme: dark){"+".p{fill:%s}.t{fill:%s;stroke:%s}.b{fill:%s;stroke:%s}.g{fill:%s;stroke:%s}"%(DARK["ink"],DARK["teal"],DARK["teal"],DARK["blue"],DARK["blue"],DARK["gold"],DARK["gold"])+"}"
import os; R=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
open(os.path.join(R,"public/logo.svg"),"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">{logo}</svg>')
open(os.path.join(R,"src/app/icon.svg"),"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>{dark_css}</style>{fav}</svg>')


# PNG icons, centred on white. The email logo is the tab icon's drawing (it is shown at 32px); the phone and
# app icons are the logo's. `scale` is pixels per drawing unit, `radius` the rounded square's corner
# (0: white to the edges, for icons the phone masks itself).
import shutil, subprocess, tempfile
FAV_BOX=(fxs[0]-ICON_POLE/2, min(ftops), fxs[-1]+ICON_POLE/2+FW, FB)
LOGO_BOX=(xs[0]-LOGO_POLE/2, min(tops), xs[-1]+LOGO_POLE/2+LOGO_FW, BOTTOM)
# Phone and app icons: the mark on a navy rounded square with white poles, so it fills the icon (on white it
# looked small and faint on a home screen).
NAVY_ICON=mark(LOGO_POLE,LOGO_FW,13.2,2.4,True,tops,xs,pole="#FFFFFF")
PNGS=[("public/email-logo.png",96,1.32,18,fav,FAV_BOX,"#fff"),("public/icon-192.png",192,2.36,38,NAVY_ICON,LOGO_BOX,INK),("public/icon-512.png",512,6.3,102,NAVY_ICON,LOGO_BOX,INK),
      ("public/icon-maskable-512.png",512,4.8,0,NAVY_ICON,LOGO_BOX,INK),("src/app/apple-icon.png",180,2.15,0,NAVY_ICON,LOGO_BOX,INK)]
if shutil.which("rsvg-convert"):
    for path,size,scale,radius,drawing,(x0,y0,x1,y1),bg in PNGS:
        tx=size/2-scale*(x0+x1)/2; ty=size/2-scale*(y0+y1)/2
        svg=(f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">'
             f'<rect width="{size}" height="{size}" rx="{radius}" fill="{bg}"/>'
             f'<g transform="translate({tx:.3f} {ty:.3f}) scale({scale})">{drawing}</g></svg>')
        with tempfile.NamedTemporaryFile("w",suffix=".svg",delete=False) as t: t.write(svg)
        subprocess.run(["rsvg-convert","-w",str(size),"-h",str(size),"-o",os.path.join(R,path),t.name],check=True)
        os.unlink(t.name)
else:
    print("rsvg-convert not found: the PNG icons were not exported")

# The email logo as a data: image for the example email shown inside the site's pages (src/lib/example-email.ts):
# there the sandboxed frame has no origin, so the site's img-src 'self' blocks the logo's own address.
import base64
with open(os.path.join(R,"public/email-logo.png"),"rb") as f: b64=base64.b64encode(f.read()).decode()
with open(os.path.join(R,"src/lib/email-logo-data.ts"),"w") as f:
    f.write("// Written by scripts/build-logo.py from public/email-logo.png: don't edit by hand.\n"
            f'export const EMAIL_LOGO_DATA_URI = "data:image/png;base64,{b64}";\n')
