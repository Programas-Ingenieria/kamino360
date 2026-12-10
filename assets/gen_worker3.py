import re
src = open(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\landxml-parser.js").read()
# extract parseLandXML
start = src.find('export function parseLandXML')
func = src[start:].replace('export function parseLandXML', 'function parseLandXML')
worker = func + '\nself.onmessage = function(e) {\n  console.log("worker received message");\n  const { text } = e.data;\n  try {\n    const t0 = performance.now();\n    const data = parseLandXML(text);\n    const t1 = performance.now();\n    console.log("worker parsed OK", data.surfaces.length, data.alignments.length, "in", (t1-t0).toFixed(0), "ms");\n    self.postMessage({ ok: true, data, time: (t1-t0).toFixed(0) });\n  } catch (err) {\n    console.error("worker error", err);\n    self.postMessage({ ok: false, error: err.message });\n  }\n};\n'
open(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\landxml-worker.js", 'w', encoding='utf-8').write(worker)
print("OK")