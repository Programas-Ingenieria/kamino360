p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
s = s.replace("buildCorridor(a, parseFloat($('corrWidth').value));", "buildCorridor(a.points, parseFloat($('corrWidth').value));")
open(p, 'w', encoding='utf-8').write(s)
print("OK")