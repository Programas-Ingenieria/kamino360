p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
lines = open(p, encoding='utf-8').read().split('\n')
# find the orphaned block: line containing 'surf.material.map = grassTex;'
for i, l in enumerate(lines):
    if 'surf.material.map = grassTex;' in l:
        print("found at", i+1, repr(l))
        # remove from the line 'const align = dxfToAlignments' down to 'const align = dxfToAlignment'
        # find index of 'const align = dxfToAlignments'
        start = None
        for j in range(i-2, max(0, i-10), -1):
            if 'dxfToAlignments(data' in lines[j]:
                start = j
                break
        print("start", start+1 if start else None)
        # find index of 'const align = dxfToAlignment'
        end = None
        for j in range(i, len(lines)):
            if 'dxfToAlignment(data' in lines[j]:
                end = j
                break
        print("end", end+1 if end else None)
        break