p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
s = open(p, encoding='utf-8').read()
old = """      try {
        const blob = new Blob([code], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        worker = new Worker(url);
      } catch (e) {"""
new = """      let url;
      try {
        const blob = new Blob([code], { type: 'application/javascript' });
        url = URL.createObjectURL(blob);
        worker = new Worker(url);
      } catch (e) {"""
assert old in s
s = s.replace(old, new)
# fix references to url in onmessage/onerror (already use url, now in scope)
open(p, 'w', encoding='utf-8').write(s)
print("OK")