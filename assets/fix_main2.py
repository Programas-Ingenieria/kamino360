p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
lines = open(p, encoding='utf-8').read().split('\n')
# remove orphaned lines 486-490 (1-based) => indices 485-489
del lines[485:490]
# fix the indentation of line 485 (now index 484)
lines[484] = "         const alignments = dxfToAlignments(data, CONFIG.vertExag);"
# replace the old align block: lines starting at 485
# find "if (align) {" and replace with "if (alignments.length > 0) {"
for i, l in enumerate(lines):
    if 'const align = dxfToAlignment(data, CONFIG.vertExag);' in l:
        lines[i] = "         const _old_align = null; // placeholder"
    if l.strip() == 'if (align) {':
        lines[i] = "         if (alignments.length > 0) {"
        # replace subsequent align references
        # find the block and replace align with a
        j = i + 1
        while j < len(lines) and not lines[j].strip().startswith('}'):
            lines[j] = lines[j].replace('align', 'a').replace('alignments.length', 'alignments.length')
            j += 1
        # insert a = alignments[0] after the if
        lines.insert(i+1, "           const a = alignments[0];")
        break
open(p, 'w', encoding='utf-8').write('\n'.join(lines))
print("OK")