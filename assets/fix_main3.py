p = r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\js\main.js"
lines = open(p, encoding='utf-8').read().split('\n')
# Remove orphaned lines (indices 485-489, 0-based) -> lines 486-490
del lines[485:490]
# Now line 485 (0-based) is "const align = dxfToAlignment(...)"
# Replace it
lines[485] = "         const alignments = dxfToAlignments(data, CONFIG.vertExag);"
# Find "if (align) {" and replace
for i, l in enumerate(lines):
    if l.strip() == 'if (align) {':
        lines[i] = "         if (alignments.length > 0) {"
        lines.insert(i+1, "           const a = alignments[0];")
        # Now replace align -> a in the following block until matching close
        j = i + 2
        depth = 1
        while j < len(lines) and depth > 0:
            s = lines[j]
            # replace whole word align with a (but not alignments)
            import re
            s2 = re.sub(r'\balignment\b', 'alignment', s)  # noop guard
            s2 = re.sub(r'(?<!alignments)\balgn\b', 'a', s)  # not needed
            # simpler: replace 'align' token not part of 'alignments'
            s2 = re.sub(r'\balign\b', 'a', s)
            lines[j] = s2
            # track braces
            depth += s.count('{') - s.count('}')
            j += 1
        break
open(p, 'w', encoding='utf-8').write('\n'.join(lines))
print("OK")