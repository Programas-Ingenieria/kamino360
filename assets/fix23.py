p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
old = "        if (surfaces.length > 0) showBBox(surfaces[0].mesh);"
new = ("        if (surfaces.length > 0) {\n"
       "          showBBox(surfaces[0].mesh);\n"
       "          const _box2 = new THREE.Box3().setFromObject(surfaces[0].mesh);\n"
       "          const _center2 = _box2.getCenter(new THREE.Vector3());\n"
       "          const _size2 = _box2.getSize(new THREE.Vector3());\n"
       "          camera.position.set(_center2.x, _center2.y + _size2.y * 0.5 + 20, _center2.z + _size2.z * 0.5 + 30);\n"
       "          camera.lookAt(_center2);\n"
       "        }")
assert old in s
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print("OK")