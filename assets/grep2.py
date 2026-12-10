p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
lines = open(p, encoding='utf-8').read().split('\n')
for i,l in enumerate(lines):
    if 'Alineamiento' in l:
        print(i+1, l)