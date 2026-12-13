# Draws the 193 Flags logo (concept 43; see src/components/brand-mark.tsx): python3 scripts/build-logo.py
# writes public/logo.svg and src/app/icon.svg. The PNG icons are exports of these drawings.
INK="#0B1F3A"; TEAL="#1E7F7A"; BLUE="#0B63CE"; GOLD="#E8A825"
DARK={"ink":"#F2F4F8","teal":"#3FA9A3","blue":"#5B92F0","gold":"#F2BC4A"}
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
logo=mark(3.6,14.2,10.8,1.4,True,tops,xs)
# favicon: straight flags, thicker poles, shorter poles, bigger flags
# centred in the square: 4 units higher and 1.4 to the right of the logo's baseline
FB=54.5; fxs=[5.8,25.4,45.0]; Hf=30.0; ftops=[FB-Hf, FB-Hf*1.25, FB-Hf*1.5]
fav=mark(5.2,12.4,12.5,0,False,ftops,fxs,FB)
dark_css="@media (prefers-color-scheme: dark){"+".p{fill:%s}.t{fill:%s}.b{fill:%s}.g{fill:%s}"%(DARK["ink"],DARK["teal"],DARK["blue"],DARK["gold"])+"}"
import os; R=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
open(os.path.join(R,"public/logo.svg"),"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">{logo}</svg>')
open(os.path.join(R,"src/app/icon.svg"),"w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>{dark_css}</style>{fav}</svg>')

