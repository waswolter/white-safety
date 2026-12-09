import sys, json; sys.path.insert(0,"/tmp/ws")
from process import *
B="/tmp/ws/build"
REG={"bayern_ammergau":("Bayern","DE-BY-20"),}
tours=[]
def bbox(lines):
    xs=[c[0] for l in lines for c in l]; ys=[c[1] for l in lines for c in l]
    return min(xs),min(ys),max(xs),max(ys)
def osm(rid,tour,region,regionID,peak):
    r=json.load(open(f"{B}/rel_{rid}.json"))
    lines=[m["coords"] for m in r["members"]]
    dem=DEM(*bbox(lines))
    asc=[m["coords"] for m in r["members"] if m["tags"].get("piste:type")!="downhill"]
    routes=[{"name":"Aufstieg","kind":"up","pts":analyse(chain(asc,dem),dem)}]
    dh=[m["coords"] for m in r["members"] if m["tags"].get("piste:type")=="downhill"]
    if dh:
        # Abfahrt: Abfahrtsweg plus der Rest bis ins Tal
        p=chain(dh+[l for l in asc],dem,start_hint=None)
        # bevorzugt die Abfahrtslinie: Pfad über Abfahrtsweg bis zu seinem unteren Ende, dann Aufstiegsweg
        dpath=chain(dh,dem); low=dpath[0]
        rest=chain(asc,dem); # Tal->Gipfel
        k=min(range(len(rest)),key=lambda i:hav(rest[i],low))
        full=rest[:k+1]+dpath
        routes.append({"name":"Abfahrt","kind":"down","pts":analyse(full[::-1],dem)})
    tours.append({"id":tour,"peak":peak,"region":region,"regionID":regionID,
      "source":"OpenStreetMap","sourceUrl":f"https://www.openstreetmap.org/relation/{rid}","license":"© OpenStreetMap-Mitwirkende (ODbL)","routes":routes})
def swiss(fname,ids,tour,peak,region,regionID,alt=None):
    d=json.load(open(f"{B}/{fname}"))
    feats=[f for f in d["results"] if f["id"].strip("{}") in ids]
    allines=[l for f in feats for l in f["geometry"]["coordinates"]]
    dem=DEM(*bbox(allines))
    routes=[]
    for i in ids:
        f=[x for x in feats if x["id"].strip("{}")==i][0]; p=f["properties"]
        lines=f["geometry"]["coordinates"]
        path=chain(lines,dem)
        desc="Abfahrt" in (p["name_de"] or "")
        if desc:
            routes.append({"name":p["name_de"],"kind":"down","diff":p["difficulty_de"],"sac":p.get("url_sac_de"),"pts":analyse(path[::-1],dem)})
        else:
            routes.append({"name":p["name_de"],"kind":"up","diff":p["difficulty_de"],"time":p.get("ascent_time_label"),"sac":p.get("url_sac_de"),"pts":analyse(path,dem)})
    tours.append({"id":tour,"peak":peak,"region":region,"regionID":regionID,"regionAlt":alt,
      "source":"swisstopo Skitourenrouten","sourceUrl":"https://map.geo.admin.ch/?layers=ch.swisstopo-karto.skitouren","license":"© swisstopo","routes":routes})
osm("15951134","scheinbergspitze","Bayern","DE-BY-20","Scheinbergspitze (1926 m)")
osm("12479207","schafreuter","Bayern","DE-BY-30","Schafreuter (2102 m)")
swiss("sw_Cotschen.json",["8f1a72c1-8f26-4fc5-a0bd-635bf9ab71f6"],"cotschen-ardez","Piz Cotschen bei Ardez (3029 m)","Graubünden","CH-7123")
swiss("sw_Cotschen.json",["2c522368-c802-4e7a-96d8-3338883d6b36"],"cotschen-lischana","Piz Cotschen bei Lischana (3044 m)","Graubünden","CH-7126")
swiss("sw_Cotschen.json",["1a61d68e-d10a-477f-a5e9-6001d24527c0"],"cotschen-muestair","Piz Cotschen im Val Müstair (3026 m)","Graubünden","CH-7231")
swiss("sw_Sarsura.json",["11c4a84d-07b4-4473-a4f3-7e3dc628a3d6","74080a93-bb5d-4884-8cbc-6cbbc8f4bd7b","f3913d7d-76ac-41df-a70e-7bed6822a75e","83a3a26d-d442-47ed-af36-93ed4de1d675","096fc0d3-6430-46b7-a180-8983d1cd174c"],"sarsura","Piz Sarsura (3178 m)","Graubünden","CH-7123")
json.dump({"tours":tours,"fields":["lon","lat","ele","dist","slope","aspect","slopeAbove","aspectAbove","eleAbove","distAbove"],
  "dem":"Mapzen Terrain Tiles (AWS Open Data), Zoom 13, ca. 13 m Raster"},open(f"{B}/routes.json","w"),separators=(",",":"))
for t in tours:
    for r in t["routes"]:
        p=r["pts"]; print(t["id"],r["name"][:40],len(p),"pts",p[0][2],"->",p[-1][2],"m, len",p[-1][3],"m, max slope",max(x[4] for x in p),"above",max(x[6] for x in p), "n>30",sum(1 for x in p if max(x[4],x[6])>30))
