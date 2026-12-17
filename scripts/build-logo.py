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
def mark(pw, fw, fh, a, wave, tops, xs, bottom=BOTTOM):
    cols=[TEAL,BLUE,GOLD]; names=["t","b","g"]; out=[]
    for i,(x,top) in enumerate(zip(xs,tops)):
        out.append(f'<path class="{names[i]}" d="{flag(x+pw/2,top+0.6,fw,fh,a,wave)}" fill="{cols[i]}"/>')
    for x,top in zip(xs,tops):
        out.append(f'<rect class="p" x="{x-pw/2:.2f}" y="{top:.2f}" width="{pw:.2f}" height="{bottom-top:.2f}" rx="{pw*0.22:.2f}" fill="{INK}"/>')
    return "".join(out)
xs=[4.6,24.0,43.4]
# poles stepping 1 : 1.2 : 1.4 from the baseline
H=37.0; tops=[BOTTOM-H, BOTTOM-H*1.2, BOTTOM-H*1.4]
# Pole widths: a quarter thicker than the first drawing (3.6 and 5.2), which looked thin beside the bold
# wordmark at 40px and faint at 32px in emails.
LOGO_POLE=4.5; ICON_POLE=6.5
logo=mark(LOGO_POLE,14.2,10.8,1.4,True,tops,xs)
# favicon: straight flags, thicker poles, shorter poles, bigger flags
# centred in the square: 4 units higher and 1.4 to the right of the logo's baseline
FB=54.5; fxs=[5.8,25.4,45.0]; Hf=30.0; ftops=[FB-Hf, FB-Hf*1.25, FB-Hf*1.5]
FW=12.4
fav=mark(ICON_POLE,FW,12.5,0,False,ftops,fxs,FB)
dark_css="@media (prefers-color-scheme: dark){"+".p{fill:%s}.t{fill:%s}.b{fill:%s}.g{fill:%s}"%(DARK["ink"],DARK["teal"],DARK["blue"],DARK["gold"])+"}"
import os; R=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
open(os.path.join(R,"public/logo.svg"),"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">{logo}</svg>')
open(os.path.join(R,"src/app/icon.svg"),"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>{dark_css}</style>{fav}</svg>')


# PNG icons, centred on white. The email logo is the tab icon's drawing (it is shown at 32px); the phone and
# app icons are the logo's. `scale` is pixels per drawing unit, `radius` the rounded square's corner
# (0: white to the edges, for icons the phone masks itself).
import shutil, subprocess, tempfile
FAV_BOX=(fxs[0]-ICON_POLE/2, min(ftops), fxs[-1]+ICON_POLE/2+FW, FB)
LOGO_BOX=(xs[0]-LOGO_POLE/2, min(tops), xs[-1]+LOGO_POLE/2+14.2, BOTTOM)
PNGS=[("public/email-logo.png",96,1.232,18,fav,FAV_BOX),("public/icon-192.png",192,2.36,38,logo,LOGO_BOX),("public/icon-512.png",512,6.25,102,logo,LOGO_BOX),
      ("public/icon-maskable-512.png",512,4.8,0,logo,LOGO_BOX),("src/app/apple-icon.png",180,2.1,0,logo,LOGO_BOX)]
if shutil.which("rsvg-convert"):
    for path,size,scale,radius,drawing,(x0,y0,x1,y1) in PNGS:
        tx=size/2-scale*(x0+x1)/2; ty=size/2-scale*(y0+y1)/2
        svg=(f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">'
             f'<rect width="{size}" height="{size}" rx="{radius}" fill="#fff"/>'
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
