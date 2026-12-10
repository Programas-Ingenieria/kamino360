p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
old = """          if (surfaces.length > 0) showBBox(surfaces[0].mesh);
                   const align = dxfToAlignments(data, CONFIG.vertExag);
          surf.material.map = grassTex;
          surf.material.needsUpdate = true;
          showBBox(surf);
          msg.push(`Superficie DXF (${data.faces.length} caras)`);
        }
        const align = dxfToAlignment(data, CONFIG.vertExag);
        if (align) {"""
new = """          if (surfaces.length > 0) showBBox(surfaces[0].mesh);
         const alignments = dxfToAlignments(data, CONFIG.vertExag);
         if (alignments.length > 0) {
           const a = alignments[0];
           drive.setPoints(a.points);
           if (drive.line && !scene.children.includes(drive.line)) scene.add(drive.line);
           buildCorridor(a.points, parseFloat($('corrWidth').value));
           msg.push(`Alineamiento "${a.layer}" (${a.points.length} pts)`);
           const c = new THREE.Vector3();
           a.points.forEach(p => c.add(p));
           c.divideScalar(a.points.length);
           camera.position.set(c.x, c.y + CONFIG.eyeHeight, c.z);
         }"""
assert old in s, "old not found"
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print("OK")