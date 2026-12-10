p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
s = s.replace("           a.forEach(p => c.add(p));", "           a.points.forEach(p => c.add(p));")
s = s.replace("           c.divideScalar(a.points.length);", "           c.divideScalar(a.points.length);")
open(p, 'w', encoding='utf-8').write(s)
print("OK")