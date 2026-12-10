p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
lines = open(p, encoding='utf-8').read().split('\n')
# remove lines 498-505 (1-based) => indices 497-504
del lines[497:505]
open(p, 'w', encoding='utf-8').write('\n'.join(lines))
print("OK")