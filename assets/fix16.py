p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
s = s.replace("         const text = await landFile.text();\n         showDiag(data);",
              "         const text = await landFile.text();\n         const data = parseDXF(text);\n         showDiag(data);")
open(p, 'w', encoding='utf-8').write(s)
print("OK")