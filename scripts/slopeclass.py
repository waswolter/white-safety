"""Hangneigungsklassen ab 30° von swisstopo (WMTS ch.swisstopo.hangneigung-ueber_30), wie loadSlopeClasses in tour.js."""
import math, os, io, urllib.request
import numpy as np
from PIL import Image
CACHE=os.environ.get("WS_CACHE","/tmp/ws/build")
COL=[(242,229,10,32.5),(244,111,36,37.5),(222,5,91,42.5),(200,137,187,47.5),(75,75,75,52.5)]
def lon2x(lon,Z): return (lon+180)/360*2**Z*256
def lat2y(lat,Z):
    r=math.radians(lat); return (1-math.log(math.tan(r)+1/math.cos(r))/math.pi)/2*2**Z*256
R=3; FRAC=0.25
def corridor(v,r=R,frac=FRAC):
    """Je Pixel die höchste Klasse, die mindestens frac der Pixel im Fenster (2r+1)² erreichen.
    Die Routenlinie ist generalisiert, die echte Spur liegt bis etwa 10 m daneben; einzelne steile Pixel zählen nicht."""
    out=np.zeros_like(v); n=(2*r+1)**2
    for c in sorted({x[3] for x in COL}):
        m=(v>=c).astype(np.int32); ii=np.pad(m,((r+1,r),(r+1,r))).cumsum(0).cumsum(1)
        cnt=ii[2*r+1:,2*r+1:]-ii[:-2*r-1,2*r+1:]-ii[2*r+1:,:-2*r-1]+ii[:-2*r-1,:-2*r-1]
        out[cnt>=frac*n]=c
    return out
class SC:
    def __init__(s,bbox,pad=0.005):
        for Z in (15,14,13):
            x0=int(lon2x(bbox[0]-pad,Z)//256); x1=int(lon2x(bbox[2]+pad,Z)//256)
            y0=int(lat2y(bbox[3]+pad,Z)//256); y1=int(lat2y(bbox[1]-pad,Z)//256)
            if (x1-x0+1)*(y1-y0+1)<=120: break
        s.Z,s.x0,s.y0=Z,x0,y0; W=(x1-x0+1)*256; H=(y1-y0+1)*256; s.v=np.zeros((H,W),np.float32)
        for ty in range(y0,y1+1):
            for tx in range(x0,x1+1):
                p=f"{CACHE}/sc_{Z}_{tx}_{ty}.png"
                if not os.path.exists(p):
                    os.makedirs(CACHE,exist_ok=True)
                    u=f"https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.hangneigung-ueber_30/default/current/3857/{Z}/{tx}/{ty}.png"
                    try: open(p,"wb").write(urllib.request.urlopen(u,timeout=60).read())
                    except Exception: continue
                a=np.asarray(Image.open(p).convert("RGBA")).astype(np.int32)
                out=np.zeros((256,256),np.float32); bd=np.full((256,256),3600)
                for r,g,b,val in COL:
                    d=(a[:,:,0]-r)**2+(a[:,:,1]-g)**2+(a[:,:,2]-b)**2
                    m=(d<bd)&(a[:,:,3]>=128); out[m]=val; bd=np.where(m,d,bd)
                s.v[(ty-y0)*256:(ty-y0+1)*256,(tx-x0)*256:(tx-x0+1)*256]=out
        s.v=corridor(s.v)
    def at(s,lon,lat):
        x=int(math.floor(lon2x(lon,s.Z)-s.x0*256)); y=int(math.floor(lat2y(lat,s.Z)-s.y0*256))
        H,W=s.v.shape
        return float(s.v[y,x]) if 0<=x<W and 0<=y<H else 0
