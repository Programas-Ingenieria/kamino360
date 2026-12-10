import re
src = open(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\landxml.js").read()
start = src.find('export function parseLandXML')
end = src.find('import * as THREE')
func = src[start:end].replace('export function parseLandXML', 'function parseLandXML')
worker = func + '\nself.onmessage = function(e) {\n  const { text } = e.data;\n  try {\n    const data = parseLandXML(text);\n    self.postMessage({ ok: true, data });\n  } catch (err) {\n    self.postMessage({ ok: false, error: err.message });\n  }\n};\n'
open(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\landxml-worker.js", 'w', encoding='utf-8').write(worker)
print("OK")