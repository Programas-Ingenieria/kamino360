p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
old = """         if (surf && !align) {
           // centrar en superficie
           const pos = surf.geometry.attributes.position;
           const c = new THREE.Vector3();
           for (let i = 0; i < pos.count; i++) c.add(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
           c.divideScalar(pos.count);
           camera.position.set(c.x, c.y + CONFIG.eyeHeight, c.z);
         }"""
s = s.replace(old, "")
open(p, 'w', encoding='utf-8').write(s)
print("OK")