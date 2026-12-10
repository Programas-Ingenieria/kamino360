p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
s = s.replace("setStatus(msg.join(' | ') || 'LandXML cargado sin elementos reconocidos.');",
              "setStatus((msg.join(' | ') || 'LandXML cargado sin elementos reconocidos.') + ' (' + (t1-t0).toFixed(0) + ' ms)');")
open(p, 'w', encoding='utf-8').write(s)
print("OK")