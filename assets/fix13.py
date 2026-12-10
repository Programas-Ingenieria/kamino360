p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
s = s.replace("163 }\n   const box = new THREE.Box3().setFromObject(mesh);",
              "163 }\n\nfunction showBBox(mesh) {\n   const box = new THREE.Box3().setFromObject(mesh);")
open(p, 'w', encoding='utf-8').write(s)
print("OK")