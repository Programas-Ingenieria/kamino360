p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
old = "        showBBox(mesh);\n"
new = ("        showBBox(mesh);\n"
       "        const _box = new THREE.Box3().setFromObject(mesh);\n"
       "        const _center = _box.getCenter(new THREE.Vector3());\n"
       "        const _size = _box.getSize(new THREE.Vector3());\n"
       "        camera.position.set(_center.x, _center.y + _size.y * 0.5 + 20, _center.z + _size.z * 0.5 + 30);\n"
       "        camera.lookAt(_center);\n")
count = s.count(old)
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print("replaced", count)