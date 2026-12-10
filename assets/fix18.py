p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
# Insert function showDiag header before "const el = $('diagInfo');"
s = s.replace("  const el = $('diagInfo');", "function showDiag(data) {\n  const el = $('diagInfo');", 1)
open(p, 'w', encoding='utf-8').write(s)
print("OK")