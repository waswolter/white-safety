"""routes.json mit Wald und Wegen (OpenStreetMap) und den Hangneigungsklassen von swisstopo neu auswerten, ohne die Routenführung zu ändern.
Aufruf: python3 scripts/update_land.py routes.json"""
import sys, os, json
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import process
from process import DEM, analyse
import land as landmod
import slopeclass
os.makedirs(process.B,exist_ok=True)
path=sys.argv[1]; d=json.load(open(path))
for t in d["tours"]:
    pts=[(q[0],q[1]) for r in t["routes"] for q in r["pts"]]
    b=(min(p[0] for p in pts),min(p[1] for p in pts),max(p[0] for p in pts),max(p[1] for p in pts))
    dem=DEM(*b); dem.sc=slopeclass.SC(b); land=landmod.load(b,dem)
    for r in t["routes"]:
        old=r["pts"]
        r["pts"]=analyse([(q[0],q[1]) for q in old],dem,land)
        p=r["pts"]
        print(t["id"],r["name"][:30],len(old),"->",len(p),"Punkte, Wald",sum(q[10] for q in p),"Weg",sum(q[11] for q in p),
              "| >30° vorher",sum(1 for q in old if max(q[4],q[6])>30),"jetzt",sum(1 for q in p if max(0 if q[10] else q[4],q[6])>30))
    t["land"]=True
d["fields"]=["lon","lat","ele","dist","slope","aspect","slopeAbove","aspectAbove","eleAbove","distAbove","forest","road"]
d["land"]="Wald und Wege: © OpenStreetMap-Mitwirkende (ODbL)"
d["slopeClasses"]="Hangneigungsklassen ab 30°: © swisstopo"
json.dump(d,open(path,"w"),separators=(",",":"),ensure_ascii=False)
