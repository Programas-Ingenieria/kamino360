p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
lines = open(p, encoding='utf-8').read().split('\n')
# Insert "function showBBox(mesh) {" before line 164 (index 163)
lines.insert(163, "function showBBox(mesh) {")
open(p, 'w', encoding='utf-8').write('\n'.join(lines))
print("OK")