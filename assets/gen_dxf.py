import ezdxf
import random

doc = ezdxf.new('R2010')
msp = doc.modelspace()

# Superficie (grid de 3DFACE)
size = 100
step = 10
for x in range(-size, size, step):
    for y in range(-size, size, step):
        z0 = (x/20)**2 + (y/20)**2 * 0.5 + random.uniform(-0.5, 0.5)
        z1 = ((x+step)/20)**2 + (y/20)**2 * 0.5 + random.uniform(-0.5, 0.5)
        z2 = ((x+step)/20)**2 + ((y+step)/20)**2 * 0.5 + random.uniform(-0.5, 0.5)
        z3 = (x/20)**2 + ((y+step)/20)**2 * 0.5 + random.uniform(-0.5, 0.5)
        msp.add_3dface([(x, y, z0), (x+step, y, z1), (x+step, y+step, z2), (x, y+step, z3)])

# Alineamiento (LWPOLYLINE)
pts = []
for i in range(0, 21):
    t = i / 20.0
    x = -80 + t * 160
    y = 30 * (t - 0.5) * (t - 0.5) * 4  # curva
    z = 5 + t * 3
    pts.append((x, y, z))
msp.add_lwpolyline([(p[0], p[1]) for p in pts], dxfattribs={'elevation': 0})

# Guardar Z en la polyline? ezdxf lwpolyline no soporta Z por vertice bien. Usar POLYLINE 3D.
msp.add_polyline3d(pts)

doc.saveas(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\assets\ejemplo.dxf")
print("OK")