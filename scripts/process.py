import json, math, io, os, urllib.request, heapq
import numpy as np
from PIL import Image
B="/tmp/ws/build"; Z=13
UA={"User-Agent":"white-safety-prototype/0.1"}
tilecache={}
def tile(x,y):
    k=(x,y)
    if k not in tilecache:
        p=f"{B}/t_{Z}_{x}_{y}.png"
        if not os.path.exists(p):
            d=urllib.request.urlopen(urllib.request.Request(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png",headers=UA),timeout=60).read()
            open(p,"wb").write(d)
        a=np.asarray(Image.open(p).convert("RGB")).astype(np.float64)
        tilecache[k]=a[:,:,0]*256+a[:,:,1]+a[:,:,2]/256-32768
    return tilecache[k]
def lon2x(lon): return (lon+180)/360*2**Z*256
def lat2y(lat):
    r=math.radians(lat); return (1-math.log(math.tan(r)+1/math.cos(r))/math.pi)/2*2**Z*256
def x2lon(x): return x/(2**Z*256)*360-180
def y2lat(y): return math.degrees(math.atan(math.sinh(math.pi*(1-2*y/(2**Z*256)))))
class DEM:
    def __init__(s,lon0,lat0,lon1,lat1,pad=0.02):
        s.x0=int(lon2x(lon0-pad))//256; s.x1=int(lon2x(lon1+pad))//256
        s.y0=int(lat2y(lat1+pad))//256; s.y1=int(lat2y(lat0-pad))//256
        rows=[np.hstack([tile(x,y) for x in range(s.x0,s.x1+1)]) for y in range(s.y0,s.y1+1)]
        s.g=np.vstack(rows)
        lat=(lat0+lat1)/2
        s.res=156543.03392*math.cos(math.radians(lat))/2**Z  # m per px
        g=s.g; r=s.res
        # Horn slope/aspect
        p=np.pad(g,1,mode='edge')
        a,b,c=p[:-2,:-2],p[:-2,1:-1],p[:-2,2:]
        d,f=p[1:-1,:-2],p[1:-1,2:]
        gg,h,i=p[2:,:-2],p[2:,1:-1],p[2:,2:]
        dzdx=((c+2*f+i)-(a+2*d+gg))/(8*r)   # east positive
        dzdy=((gg+2*h+i)-(a+2*b+c))/(8*r)   # south positive (rows go south)
        s.slope=np.degrees(np.arctan(np.hypot(dzdx,dzdy)))
        # aspect = direction the slope faces (downhill), deg from north clockwise
        s.aspect=(np.degrees(np.arctan2(-dzdx, dzdy))+360)%360
        s.dzdx,s.dzdy=dzdx,dzdy
    def px(s,lon,lat): return lon2x(lon)-s.x0*256, lat2y(lat)-s.y0*256
    def samp(s,arr,lon,lat):
        x,y=s.px(lon,lat); x0,y0=int(x),int(y); fx,fy=x-x0,y-y0
        a=arr[y0:y0+2,x0:x0+2]
        return a[0,0]*(1-fx)*(1-fy)+a[0,1]*fx*(1-fy)+a[1,0]*(1-fx)*fy+a[1,1]*fx*fy
    def near(s,arr,lon,lat):
        x,y=s.px(lon,lat); return arr[int(round(y)),int(round(x))]
    def ele(s,lon,lat): return s.samp(s.g,lon,lat)
def hav(a,b):
    R=6371000; la1,la2=math.radians(a[1]),math.radians(b[1]); dl=math.radians(b[0]-a[0])
    h=math.sin((la2-la1)/2)**2+math.cos(la1)*math.cos(la2)*math.sin(dl/2)**2
    return 2*R*math.asin(math.sqrt(h))
def chain(lines, dem, start_hint=None):
    """Graph aus allen Linien, Lücken <40 m verbinden, Pfad vom tiefsten Endpunkt zum höchsten Punkt."""
    key=lambda c:(round(c[0],6),round(c[1],6))
    adj={}
    def add(u,v):
        w=hav(u,v); adj.setdefault(u,[]).append((v,w)); adj.setdefault(v,[]).append((u,w))
    for l in lines:
        l=[key(c) for c in l]
        for u,v in zip(l,l[1:]):
            if u!=v: add(u,v)
    nodes=list(adj)
    ends=[n for n in nodes if len(adj[n])==1]
    for i,u in enumerate(ends):
        for v in nodes:
            if v!=u and hav(u,v)<40 and v not in [x for x,_ in adj[u]]: add(u,v)
    top=max(nodes,key=lambda n:dem.ele(*n))
    cands=ends or nodes
    start=start_hint and min(nodes,key=lambda n:hav(n,start_hint)) or min(cands,key=lambda n:dem.ele(*n))
    dist={start:0}; prev={}; pq=[(0,start)]
    while pq:
        d,u=heapq.heappop(pq)
        if u==top: break
        if d>dist[u]: continue
        for v,w in adj[u]:
            if d+w<dist.get(v,1e18): dist[v]=d+w; prev[v]=u; heapq.heappush(pq,(d+w,v))
    if top not in prev and top!=start: raise RuntimeError("kein Weg zum Gipfel")
    path=[top]
    while path[-1]!=start: path.append(prev[path[-1]])
    return path[::-1]
def resample(path,step=15):
    out=[path[0]]; carry=0
    for a,b in zip(path,path[1:]):
        d=hav(a,b); t=step-carry
        while t<=d:
            f=t/d; out.append((a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f)); t+=step
        carry=d-(t-step)
    if out[-1]!=path[-1]: out.append(path[-1])
    return out
def slope_at(dem,lon,lat):
    """Hangneigung an der Spur: Mapzen, angehoben auf die swisstopo-Klasse im Korridor (Klassenmitte), wenn die höher ist.
    Nur für die Spur selbst; die Suche über der Spur bleibt beim Mapzen-Gelände (siehe slopeAt in tour.js)."""
    s=float(dem.samp(dem.slope,lon,lat)); sc=getattr(dem,"sc",None); c=sc.at(lon,lat) if sc else 0
    return c if c and s<c-2.5 else s
def above(dem,lon,lat,land=None,on_road=False):
    """Steilstes offenes Gelände direkt oberhalb: dem Gefälle bergauf folgen.
    Waldzellen zählen nicht, der Weg durch den Wald wird aber weiterverfolgt (bis 300 m),
    im Freien höchstens 150 m. Entspricht above() in tour.js."""
    start_open=not on_road and not (land and land.forest(lon,lat))
    best=(slope_at(dem,lon,lat) if start_open else 0,dem.near(dem.aspect,lon,lat),dem.ele(lon,lat),0)
    mlat=111320; mlon=111320*math.cos(math.radians(lat)); d=0; opn=0; x,y=lon,lat
    while opn<150 and d<300:
        gx=dem.samp(dem.dzdx,x,y); gy=-dem.samp(dem.dzdy,x,y)  # north positive
        n=math.hypot(gx,gy)
        if n<0.05: break  # flach: kein Hang darüber
        x+=gx/n*10/mlon; y+=gy/n*10/mlat; d+=10
        if land and land.forest(x,y): continue
        opn+=10
        sl=dem.samp(dem.slope,x,y)
        if sl>best[0]: best=(sl,dem.near(dem.aspect,x,y),dem.ele(x,y),d)
    return best
def analyse(path,dem,land=None):
    """Felder: lon, lat, ele, dist, slope, aspect, slopeAbove, aspectAbove, eleAbove, distAbove, forest, road.
    Auf einem Weg ist slope die Steigung des Wegs (über ±30 m), nicht die Flanke, die er quert."""
    pts=resample(path); n=len(pts); out=[]
    ele=[dem.ele(lon,lat) for lon,lat in pts]
    dist=[0]
    for i in range(1,n): dist.append(dist[-1]+hav(pts[i-1],pts[i]))
    for i,(lon,lat) in enumerate(pts):
        forest=int(bool(land and land.forest(lon,lat))); road=int(bool(land and land.road(lon,lat)))
        s=slope_at(dem,lon,lat); a=dem.near(dem.aspect,lon,lat)
        if road:
            i0,i1=max(0,i-2),min(n-1,i+2)
            s=math.degrees(math.atan(abs(ele[i1]-ele[i0])/(dist[i1]-dist[i0]))) if dist[i1]>dist[i0] else 0
        sa,aa,ea,da=above(dem,lon,lat,land,road)
        out.append([round(lon,6),round(lat,6),round(ele[i]),round(dist[i]),round(float(s),1),round(float(a)),round(float(sa),1),round(float(aa)),round(float(ea)),round(da),forest,road])
    return out
