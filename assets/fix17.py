p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
lines = open(p, encoding='utf-8').read().split('\n')
# find line with showDiag(data) and insert parseDXF before it
for i, l in enumerate(lines):
    if 'showDiag(data);' in l:
        lines.insert(i, "         const data = parseDXF(text);")
        break
open(p, 'w', encoding='utf-8').write('\n'.join(lines))
print("OK")