import re
src = open(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\landxml.js").read()
# extract parseLandXML function
start = src.find('export function parseLandXML')
end = src.find('export function surfaceToMesh')
func = src[start:end].replace('export function parseLandXML', 'function parseLandXML')
# build worker
worker = func + '\nself.onmessage = function(e) {\n  const { text } = e.data;\n  try {\n    const data = parseLandXML(text);\n    self.postMessage({ ok: true, data });\n  } catch (err) {\n    self.postMessage({ ok: false, error: err.message });\n  }\n};\n'
open(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\landxml-worker.js", 'w', encoding='utf-8').write(worker)
print("OK")