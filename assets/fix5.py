p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
s = s.replace("       } catch (e) {\n         console.error(e);\n       }", "       } catch (e) {\n         console.error(e);\n         setStatus('Error DXF: ' + e.message + ' | ' + (e.stack || ''));\n       }")
open(p, 'w', encoding='utf-8').write(s)
print("OK")