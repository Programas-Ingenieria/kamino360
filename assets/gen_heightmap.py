import numpy as np
from PIL import Image
w,h = 256,256
x = np.linspace(-1,1,w)
z = np.linspace(-1,1,h)
X,Z = np.meshgrid(x,z)
Y = 0.5*np.sin(X*3)*np.cos(Z*2) + 0.3*np.sin((X+Z)*5) + 0.2*np.random.rand(h,w)
Y = (Y - Y.min())/(Y.max()-Y.min())
img = Image.fromarray((Y*255).astype(np.uint8), mode='L')
img.save(r"C:\Users\PC\Desktop\AUTO LISP 2026\Programa 2027\assets\ejemplo_heightmap.png")
print("OK")