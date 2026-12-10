p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
s = s.replace("msg.push(`Alineamiento DXF (${a.length} pts)`);", "msg.push(`Alineamiento \"${a.layer}\" (${a.points.length} pts)`);")
open(p, 'w', encoding='utf-8').write(s)
print("OK")