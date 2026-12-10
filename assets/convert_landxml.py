import xml.etree.ElementTree as ET
import json, sys, os

def parse_landxml(path):
    tree = ET.parse(path)
    root = tree.getroot()
    NS = '{http://www.landxml.org/schema/LandXML-1.2}'
    result = {'surfaces': [], 'alignments': [], 'profiles': []}

    # Superficies
    for surf in root.findall('.//'+NS+'Surface'):
        name = surf.get('name', 'Surface')
        pnts_node = surf.find('.//'+NS+'Pnts')
        faces_node = surf.find('.//'+NS+'Faces')
        points = []
        idmap = {}
        if pnts_node is not None:
            for p in pnts_node.findall(NS+'P'):
                pid = p.get('id')
                coords = p.text.strip().split()
                if len(coords) >= 3:
                    pt = {'id': pid, 'x': float(coords[0]), 'y': float(coords[1]), 'z': float(coords[2])}
                    points.append(pt)
                    idmap[pid] = len(points)-1
        faces = []
        if faces_node is not None:
            for f in faces_node.findall(NS+'F'):
                ids = f.text.strip().split()
                if len(ids) >= 3:
                    i0, i1, i2 = idmap.get(ids[0]), idmap.get(ids[1]), idmap.get(ids[2])
                    if i0 is not None and i1 is not None and i2 is not None:
                        faces.append([i0, i1, i2])
        if points:
            result['surfaces'].append({'name': name, 'points': points, 'faces': faces})

    # Alineamientos
    for al in root.findall('.//'+NS+'Alignment'):
        name = al.get('name', 'Alignment')
        pts = []
        cg = al.find(NS+'CoordGeom')
        if cg is not None:
            for line in cg.findall(NS+'Line'):
                s = line.find(NS+'Start'); e = line.find(NS+'End')
                if s is not None and e is not None:
                    sc = s.text.strip().split(); ec = e.text.strip().split()
                    if len(sc) >= 2 and len(ec) >= 2:
                        pts.append({'x':float(sc[0]),'y':float(sc[1]),'z':float(sc[2]) if len(sc)>=3 else 0})
                        pts.append({'x':float(ec[0]),'y':float(ec[1]),'z':float(ec[2]) if len(ec)>=3 else 0})
            for curve in cg.findall(NS+'Curve'):
                center = curve.find(NS+'Center'); start = curve.find(NS+'Start'); end = curve.find(NS+'End')
                rot = curve.get('rot', 'cw')
                if center is not None and start is not None and end is not None:
                    c = center.text.strip().split(); s = start.text.strip().split(); e = end.text.strip().split()
                    if len(c) >= 2 and len(s) >= 2 and len(e) >= 2:
                        cx, cy = float(c[0]), float(c[1])
                        r = ((float(s[0])-cx)**2 + (float(s[1])-cy)**2)**0.5
                        a0 = __import__('math').atan2(float(s[1])-cy, float(s[0])-cx)
                        a1 = __import__('math').atan2(float(e[1])-cy, float(e[0])-cx)
                        delta = a1 - a0
                        if rot == 'cw' and delta > 0: delta -= 2*__import__('math').pi
                        if rot == 'ccw' and delta < 0: delta += 2*__import__('math').pi
                        steps = max(8, int(abs(delta)*r/2))
                        for i in range(steps+1):
                            a = a0 + delta*(i/steps)
                            pts.append({'x': cx + r*__import__('math').cos(a), 'y': cy + r*__import__('math').sin(a), 'z': 0})
            for sp in cg.findall(NS+'Spiral'):
                s = sp.find(NS+'Start'); e = sp.find(NS+'End')
                if s is not None and e is not None:
                    sc = s.text.strip().split(); ec = e.text.strip().split()
                    if len(sc) >= 2 and len(ec) >= 2:
                        steps = 12
                        for i in range(steps+1):
                            t = i/steps
                            pts.append({'x': float(sc[0])+(float(ec[0])-float(sc[0]))*t,
                                       'y': float(sc[1])+(float(ec[1])-float(sc[1]))*t, 'z': 0})
        # clean duplicates
        clean = []
        for p in pts:
            if not clean or ((p['x']-clean[-1]['x'])**2+(p['y']-clean[-1]['y'])**2)**0.5 > 1e-6:
                clean.append(p)
        if len(clean) >= 2:
            result['alignments'].append({'name': name, 'points': clean})

        # Perfiles
        for prof in al.findall('.//'+NS+'Profile'):
            pname = prof.get('name', 'Profile')
            pvis = []
            for pvi in prof.findall('.//'+NS+'PVI'):
                st = pvi.get('station') or pvi.get('sta')
                el = pvi.get('elev') or pvi.get('elevation')
                if st is not None and el is not None:
                    pvis.append({'station': float(st), 'elev': float(el)})
            for p in prof.findall('.//'+NS+'P'):
                coords = p.text.strip().split()
                if len(coords) >= 2:
                    pvis.append({'station': float(coords[0]), 'elev': float(coords[1])})
            if pvis:
                result['profiles'].append({'name': pname, 'points': pvis})

    # Perfiles sueltos
    for prof in root.findall('.//'+NS+'Profiles/'+NS+'Profile'):
        pname = prof.get('name', 'Profile')
        pvis = []
        for pvi in prof.findall('.//'+NS+'PVI'):
            st = pvi.get('station') or pvi.get('sta')
            el = pvi.get('elev') or pvi.get('elevation')
            if st is not None and el is not None:
                pvis.append({'station': float(st), 'elev': float(el)})
        for p in prof.findall('.//'+NS+'P'):
            coords = p.text.strip().split()
            if len(coords) >= 2:
                pvis.append({'station': float(coords[0]), 'elev': float(coords[1])})
        if pvis:
            result['profiles'].append({'name': pname, 'points': pvis})

    return result

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print("Uso: python convert_landxml.py <archivo.xml> [salida.json]")
        sys.exit(1)
    inp = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.splitext(inp)[0] + '.json'
    data = parse_landxml(inp)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(data, f)
    print(f"Convertido: {inp} -> {out}")
    print(f"  Superficies: {len(data['surfaces'])}, Alineamientos: {len(data['alignments'])}, Perfiles: {len(data['profiles'])}")