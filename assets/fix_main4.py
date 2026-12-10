p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
# remove duplicate line
s = s.replace("                   const align = dxfToAlignments(data, CONFIG.vertExag);\n         const alignments = dxfToAlignments(data, CONFIG.vertExag);",
              "         const alignments = dxfToAlignments(data, CONFIG.vertExag);")
# fix a -> a.points
s = s.replace("           drive.setPoints(a);", "           drive.setPoints(a.points);")
s = s.replace("           buildCorridor(a, parseFloat($('corrWidth').value));", "           buildCorridor(a.points, parseFloat($('corrWidth').value));")
s = s.replace("           msg.push(`Alineamiento DXF (${a.length} pts)`);", "           msg.push(`Alineamiento \"${a.layer}\" (${a.points.length} pts)`);")
s = s.replace("           a.forEach(p => c.add(p));", "           a.points.forEach(p => c.add(p));")
s = s.replace("           c.divideScalar(a.length);", "           c.divideScalar(a.points.length);")
# remove orphaned surf block
old2 = """         if (surf && !align) {
           // centrar en superficie
           const pos = surf.geometry.attributes.position;
           const c = new THREE.Vector3();
           for (let i = 0; i < pos.count; i++) c.add(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
           c.divideScalar(pos.count);
           camera.position.set(c.x, c.y + CONFIG.eyeHeight, c.z);
         }"""
s = s.replace(old2, "")
open(p, 'w', encoding='utf-8').write(s)
print("OK")