"""Wald und befahrbare Wege aus OpenStreetMap (API 0.6) für die vorberechneten Touren.
Entspricht Land / loadLand in tour.js (dort über Overpass)."""
import math, os, json, urllib.request, xml.etree.ElementTree as ET
UA={"User-Agent":"white-safety-prototype/0.1"}
ROADS={"track","service","unclassified","tertiary","secondary","primary","residential","living_street","road"}
CACHE=os.environ.get("WS_CACHE","/tmp/ws/build")
def _get(url,name):
    p=os.path.join(CACHE,name)
    if not os.path.exists(p):
        os.makedirs(CACHE,exist_ok=True)
        d=urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=120).read()
        open(p,"wb").write(d)
    return ET.parse(p).getroot()
def _same(a,b): return abs(a[0]-b[0])<1e-7 and abs(a[1]-b[1])<1e-7
def rings(ways):
    out=[]; opn=[]
    for w in ways:
        if len(w)<2: continue
        (out if _same(w[0],w[-1]) else opn).append(list(w))
    while opn:
        r=opn.pop(); grown=True
        while grown and not _same(r[0],r[-1]):
            grown=False
            for i,w in enumerate(opn):
                if _same(w[0],r[-1]): r=r+w[1:]
                elif _same(w[-1],r[-1]): r=r+w[:-1][::-1]
                else: continue
                opn.pop(i); grown=True; break
        if len(r)>2: out.append(r)
    return out
class Land:
    def __init__(s,dem):
        s.dem=dem; H,W=dem.g.shape; s.W,s.H=W,H; s.m=bytearray(W*H); s.cells={}; s.mlon=None
    def fill(s,rs):
        rows={}
        for r in rs:
            P=[s.dem.px(*c) for c in r]
            for i in range(len(P)):
                a,b=P[i],P[(i+1)%len(P)]
                if a[1]==b[1]: continue
                lo,hi=min(a[1],b[1]),max(a[1],b[1])
                y=max(0,math.ceil(lo))
                while y<min(s.H,hi):
                    rows.setdefault(y,[]).append(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1])); y+=1
        for y,xs in rows.items():
            xs.sort()
            for k in range(0,len(xs)-1,2):
                for x in range(max(0,math.ceil(xs[k])),min(s.W,math.ceil(xs[k+1]))): s.m[y*s.W+x]=1
    def forest(s,lon,lat):
        x,y=s.dem.px(lon,lat); ix,iy=int(math.floor(x+0.5)),int(math.floor(y+0.5))
        return 0<=ix<s.W and 0<=iy<s.H and s.m[iy*s.W+ix]==1
    def add_road(s,l):
        if not s.mlon: s.mlon=111320*math.cos(math.radians(l[0][1]))  # ein fester Maßstab für alle Wege
        mlon=s.mlon
        for i in range(1,len(l)):
            a=(l[i-1][0]*mlon,l[i-1][1]*111320); b=(l[i][0]*mlon,l[i][1]*111320)
            for cx in range(math.floor(min(a[0],b[0])/100),math.floor(max(a[0],b[0])/100)+1):
                for cy in range(math.floor(min(a[1],b[1])/100),math.floor(max(a[1],b[1])/100)+1):
                    s.cells.setdefault((cx,cy),[]).append((a,b))
    def road(s,lon,lat,tol=12):
        if not s.mlon: return False
        p=(lon*s.mlon,lat*111320); cx,cy=math.floor(p[0]/100),math.floor(p[1]/100)
        for dx in (-1,0,1):
            for dy in (-1,0,1):
                for a,b in s.cells.get((cx+dx,cy+dy),()):
                    vx,vy=b[0]-a[0],b[1]-a[1]; L2=vx*vx+vy*vy
                    t=max(0,min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vy)/L2)) if L2 else 0
                    if math.hypot(p[0]-a[0]-t*vx,p[1]-a[1]-t*vy)<=tol: return True
        return False
def load(bbox,dem,step=0.04):
    """bbox = lon0, lat0, lon1, lat1. Lädt in Kacheln, Waldrelationen vollständig."""
    w,s_,e,n=bbox[0]-0.01,bbox[1]-0.01,bbox[2]+0.01,bbox[3]+0.01
    nodes={}; ways={}; wtags={}; rels=set()
    def eat(root):
        for nd in root.iter("node"): nodes[nd.get("id")]=(float(nd.get("lon")),float(nd.get("lat")))
        for wy in root.iter("way"):
            ways[wy.get("id")]=[x.get("ref") for x in wy.findall("nd")]
            wtags[wy.get("id")]={t.get("k"):t.get("v") for t in wy.findall("tag")}
        for r in root.iter("relation"):
            tg={t.get("k"):t.get("v") for t in r.findall("tag")}
            if tg.get("landuse")=="forest" or tg.get("natural")=="wood": rels.add(r.get("id"))
    x=w
    while x<e:
        y=s_
        while y<n:
            b=f"{x:.4f},{y:.4f},{min(e,x+step):.4f},{min(n,y+step):.4f}"
            eat(_get(f"https://api.openstreetmap.org/api/0.6/map?bbox={b}",f"osm_{b}.xml")); y+=step
        x+=step
    land=Land(dem)
    geo=lambda wid:[nodes[r] for r in ways.get(wid,[]) if r in nodes]
    for wid,tg in wtags.items():
        if tg.get("highway") in ROADS:
            l=geo(wid)
            if len(l)>1: land.add_road(l)
        elif tg.get("landuse")=="forest" or tg.get("natural")=="wood":
            l=geo(wid)
            if len(l)>3 and _same(l[0],l[-1]): land.fill([l])
    for rid in sorted(rels):
        root=_get(f"https://api.openstreetmap.org/api/0.6/relation/{rid}/full",f"rel_full_{rid}.xml")
        eat(root)
        r=[x for x in root.iter("relation") if x.get("id")==rid][0]
        land.fill(rings([geo(m.get("ref")) for m in r.findall("member") if m.get("type")=="way"]))
    return land
