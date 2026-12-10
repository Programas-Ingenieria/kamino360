p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
old = "        showBBox(mesh);\n        msg.push(`Superficie \"${s.name}\" (${s.points.length} pts)`);"
new = "        showBBox(mesh);\n        const box = new THREE.Box3().setFromObject(mesh);\n        const center = box.getCenter(new THREE.Vector3());\n        camera.position.set(center.x, center.y + (box.getSize(new THREE.Vector3()).y * 0.5 + 20), center.z + 50);\n        camera.lookAt(center);\n        msg.push(`Superficie \"${s.name}\" (${s.points.length} pts)`);"
assert old in s, "old not found"
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print("OK")