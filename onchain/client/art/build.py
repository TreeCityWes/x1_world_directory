"""Models the whole cast and scenery, bakes ambient occlusion into vertex colours,
and exports one GLB.  blender -b -P client/art/build.py -- <out.glb> [preview.png]

Convention: +X right, -Y forward (glTF +Z), 1 unit = 1 world unit.
Vertex colour RGB = albedo x AO, A = 1 - glow (so plain viewers show it opaque).
"""
import bpy, math, sys, random
import numpy as np
from mathutils import Vector, Matrix, noise

args = sys.argv[sys.argv.index("--") + 1:]
OUT, PREVIEW = args[0], (args[1] if len(args) > 1 else None)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
random.seed(7)

def rgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c]

def paint(o, col, glow=0.0, col2=None, axis=2):
    """Flat colour, or a gradient from col (low) to col2 (high) along an axis."""
    me = o.data
    a = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    v = np.array([p.co[:] for p in me.vertices])
    n = len(v)
    c = np.tile(np.array(rgb(col)), (n, 1))
    if col2:
        t = (v[:, axis] - v[:, axis].min()) / max(1e-6, np.ptp(v[:, axis]))
        c = c * (1 - t[:, None]) + np.array(rgb(col2)) * t[:, None]
    a.data.foreach_set("color", np.hstack([c, np.full((n, 1), glow)]).astype(np.float32).ravel())
    return o

def obj(verts, faces, name="p"):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.update()
    o = bpy.data.objects.new(name, me); scene.collection.objects.link(o)
    return o

def finish(o, smooth=True):
    for p in o.data.polygons: p.use_smooth = smooth
    return o

def lathe(profile, seg=20, squash=(1, 1), at=(0, 0, 0), smooth=True):
    """Revolve [(radius, z)...] around Z. Radius 0 ends close to a point."""
    vs, fs = [], []
    for r, z in profile:
        for i in range(seg):
            a = 2 * math.pi * i / seg
            vs.append((math.cos(a) * r * squash[0] + at[0], math.sin(a) * r * squash[1] + at[1], z + at[2]))
    for j in range(len(profile) - 1):
        for i in range(seg):
            k = (i + 1) % seg
            fs.append((j * seg + i, j * seg + k, (j + 1) * seg + k, (j + 1) * seg + i))
    fs.append(tuple(range(seg))[::-1]); m = (len(profile) - 1) * seg; fs.append(tuple(range(m, m + seg)))
    return finish(obj(vs, fs), smooth)

def spline(pts, n):
    """Smooth a short profile with Catmull-Rom."""
    p = [Vector(q) for q in pts]; p = [2 * p[0] - p[1]] + p + [2 * p[-1] - p[-2]]; out = []
    for i in range(1, len(p) - 2):
        for s in range(n):
            t = s / n
            out.append(.5 * ((2 * p[i]) + (p[i + 1] - p[i - 1]) * t + (2 * p[i - 1] - 5 * p[i] + 4 * p[i + 1] - p[i + 2]) * t * t + (3 * p[i] - p[i - 1] - 3 * p[i + 1] + p[i + 2]) * t ** 3))
    return out + [p[-2]]

def body(profile, n=3, **k):
    return lathe([(max(.001, q[0]), q[1]) for q in spline([(a, b, 0) for a, b in profile], n)], **k)

def ball(r, at=(0, 0, 0), scale=(1, 1, 1), sub=3):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=r, location=(0, 0, 0)); o = bpy.context.object
    o.data.transform(Matrix.Translation(at) @ Matrix.Diagonal((*scale, 1))); return finish(o)

def box(size, at=(0, 0, 0), rot=(0, 0, 0), bevel=.03, seg=2):
    bpy.ops.mesh.primitive_cube_add(size=1); o = bpy.context.object
    o.data.transform(Matrix.Diagonal((*size, 1)))
    if bevel:
        m = o.modifiers.new("b", "BEVEL"); m.width = bevel; m.segments = seg; bpy.ops.object.modifier_apply(modifier="b")
    o.data.transform(Matrix.Translation(at) @ Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[0], 4, "X"))
    return finish(o)

def tube(path, radii, seg=10, flat=1.0):
    """Sweep a circle along points: horns, tails, limbs."""
    pts = [Vector(p) for p in path]; vs, fs = [], []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        u = t.cross(Vector((0, 1, 0)) if abs(t.y) < .9 else Vector((1, 0, 0))).normalized(); w = t.cross(u)
        for s in range(seg):
            a = 2 * math.pi * s / seg; vs.append(p + (u * math.cos(a) + w * math.sin(a) * flat) * max(radii[i], .002))
    for j in range(len(pts) - 1):
        for i in range(seg):
            k = (i + 1) % seg; fs.append((j * seg + i, j * seg + k, (j + 1) * seg + k, (j + 1) * seg + i))
    fs += [tuple(range(seg))[::-1], tuple(range(len(vs) - seg, len(vs)))]
    return finish(obj([v[:] for v in vs], fs))

def curve(a, b, c, n=8):
    a, b, c = map(Vector, (a, b, c)); return [(a * (1 - t) ** 2 + b * 2 * t * (1 - t) + c * t * t)[:] for t in [i / (n - 1) for i in range(n)]]

def taper(r, n=8, p=1.0): return [r * (1 - (i / (n - 1)) ** p) for i in range(n)]

def horn(side, base, tip, bend, r, col="#efe6cf", col2="#d8433a"):
    s = side; f = lambda v: (v[0] * s, v[1], v[2])
    return paint(tube(curve(f(base), f(bend), f(tip)), taper(r, p=1.4)), col, 0, col2)

def mask(w, h, at, tilt=0.0, bulge=.5, col="#f3ede0", chin=.72, n=14):
    """A curved face plate, front at -Y, narrowing to a chin."""
    vs, fs = [], []
    for j in range(n + 1):
        v = j / n * 2 - 1
        half = math.sqrt(max(0, 1 - abs(v) ** 2.6)); half *= 1 if v > 0 else 1 - (1 - chin) * -v
        for i in range(n + 1):
            u = (i / n * 2 - 1) * half
            vs.append((u * w, -bulge * (1 - .55 * u * u - .35 * v * v) * w, v * h))
    for j in range(n):
        for i in range(n):
            a = j * (n + 1) + i; fs.append((a, a + 1, a + n + 2, a + n + 1))
    o = obj(vs, fs); bpy.context.view_layer.objects.active = o; o.select_set(True)
    m = o.modifiers.new("s", "SOLIDIFY"); m.thickness = .05; m.offset = -1; bpy.ops.object.modifier_apply(modifier="s"); o.select_set(False)
    o.data.transform(Matrix.Translation(at) @ Matrix.Rotation(tilt, 4, "X"))
    return paint(finish(o), col)

def eye(x, z, y, w, h, slant, col="#ffb03a", glow=1.0):
    """Angry slanted eye: a flat glowing lens."""
    return paint((lambda o: (o.data.transform(Matrix.Translation((x, y, z)) @ Matrix.Rotation(slant, 4, "Y")), o)[1])(ball(1, scale=(w, .035, h), sub=2)), col, glow)

def join(parts, name):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts: p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1: bpy.ops.object.join()
    o = bpy.context.object; o.name = o.data.name = name
    return o

INK, INK2 = "#141a33", "#2c3766"
RED, HOT, GOLD, CYAN, WHITE = "#d8433a", "#ff6a2b", "#f0c75e", "#7dd3fc", "#f3ede0"

# ------------------------------------------------------------------ enemies
def grunt():
    p = [paint(body([(0, 0), (.44, .02), (.56, .22), (.47, .62), (.33, .92), (.1, 1.08), (0, 1.1)]), INK, 0, INK2)]
    p += [mask(.36, .34, (0, -.3, .66), -.18), eye(-.15, .7, -.5, .1, .055, .42), eye(.15, .7, -.5, .1, .055, -.42)]
    p += [paint(box((.2, .03, .05), (0, -.485, .49), bevel=.012), "#7c1f22"), paint(ball(.045, (0, -.51, .82), (1, .6, 1.5), 2), RED)]
    p += [horn(s, (.2, -.28, .9), (.3, -.36, 1.3), (.36, -.24, 1.08), .085) for s in (-1, 1)]
    p += [paint(tube(curve((.46 * s, 0, .55), (.72 * s, -.1, .5), (.66 * s, -.34, .3)), [.13, .13, .12, .11, .11, .12, .13, .05]), INK2, 0, INK) for s in (-1, 1)]
    return join(p, "grunt")

def runner():
    p = [paint(tube(curve((0, .62, .34), (0, .1, .62), (0, -.42, .56), 9), [.06, .2, .3, .34, .34, .31, .27, .22, .12], 14, .9), INK, 0, INK2)]
    p += [mask(.27, .3, (0, -.42, .66), -.45, .75, chin=.35), eye(-.12, .73, -.63, .1, .04, .6), eye(.12, .73, -.63, .1, .04, -.6)]
    p += [paint(ball(.05, (0, -.7, .5), sub=2), "#1a1420")]
    for s in (-1, 1):
        p += [paint(tube([(.15 * s, -.38, .85), (.2 * s, -.34, 1.05), (.25 * s, -.26, 1.34)], [.11, .085, .005], 8, .5), WHITE, 0, HOT)]
        p += [paint(box((.035, .03, .16), (.2 * s, -.55, .58), (0, .5 * s, 0), .01), RED)]
        p += [paint(tube(curve((.2 * s, y, .4), (.36 * s, y - .05, .3), (.3 * s, y - .16, .02), 6), [.1, .09, .075, .06, .055, .07]), INK) for y in (-.2, .34)]
    p += [paint(tube(curve((0, .55, .4), (0, 1.15, .55), (.12, 1.2, 1.15), 10), [.06, .11, .16, .2, .22, .21, .18, .13, .07, .005], 12), INK2, .0, HOT)]
    return join(p, "runner")

def archer():
    p = [paint(body([(0, 0), (.36, .02), (.34, .3), (.24, .8), (.2, 1.15), (.16, 1.3), (0, 1.32)]), "#1c2342", 0, "#38406e")]
    p += [paint(lathe([(.001, 1.72), (.1, 1.67), (.4, 1.46), (.74, 1.26), (.76, 1.235), (.7, 1.24), (.3, 1.38), (.001, 1.42)][::-1], 24), "#8a6a3a", 0, "#e0bb74")]
    p += [paint(lathe([(.745, 1.262), (.775, 1.25), (.775, 1.228), (.745, 1.232)][::-1], 24), RED)]
    p += [eye(0, 1.14, -.215, .1, .075, 0, HOT), paint(tube([(0, -.24, 1.02), (0, -.3, .96), (0, -.24, .9)], [.02, .03, .02], 6), "#141a33")]
    bow = curve((.42, -.32, 1.32), (.62, -.86, .8), (.42, -.32, .22), 13)
    p += [paint(tube(bow, [.012, .025, .034, .04, .044, .05, .055, .05, .044, .04, .034, .025, .012], 8), RED, 0, GOLD), paint(tube([bow[0], bow[-1]], [.009, .009], 5), CYAN, .5)]
    p += [paint(tube(curve((.18, -.05, 1.02), (.42, -.1, .95), (.48, -.5, .8), 6), [.09, .085, .08, .07, .06, .06]), "#38406e")]
    return join(p, "archer")

def brute():
    p = [paint(body([(0, 0), (.62, .02), (.86, .5), (.98, 1.1), (.82, 1.68), (.4, 1.98), (0, 2.02)], squash=(1, .82), seg=26), INK, 0, "#3a2a4a")]
    p += [mask(.56, .52, (0, -.56, 1.36), -.12, .5, RED, .9), eye(-.24, 1.45, -.86, .16, .075, .4, "#ffd24a"), eye(.24, 1.45, -.86, .16, .075, -.4, "#ffd24a")]
    p += [paint(ball(.11, (0, -.88, 1.3), (1.2, 1, .8), 2), "#8e2420"), paint(box((.5, .06, .1), (0, -.84, 1.06), bevel=.03), "#2a0f14")]
    for s in (-1, 1):
        p += [horn(s, (.42, -.3, 1.82), (.86, -.52, 2.6), (.98, -.2, 2.05), .17, "#efe6cf", "#7a5a3a"), paint(tube([(.17 * s, -.87, 1.05), (.18 * s, -.95, 1.16), (.17 * s, -.96, 1.3)], [.05, .04, .003], 8), WHITE)]
        p += [paint(ball(.42, (.92 * s, .02, 1.5), (1, .95, .72)), "#7a2224", 0, "#c8403a"), paint(lathe([(.3, 0), (.33, .03), (.3, .06)], 16, at=(.94 * s, .02, 1.74)), GOLD)]
        p += [paint(tube(curve((.95 * s, 0, 1.3), (1.3 * s, -.15, .9), (1.12 * s, -.5, .5), 7), [.27, .27, .26, .25, .27, .32, .2], 12), INK2, 0, "#3a2a4a")]
    p += [paint(lathe([(.93, .74), (.99, .8), (.99, .92), (.93, .98)], 26, (1, .84)), GOLD, 0, "#c9a13b"), paint(ball(.17, (0, -.82, .84), (1, .5, 1), 2), CYAN, .25)]
    return join(p, "brute")

def bomber():
    prof = [(.2, .16)] + [(.52 * math.sin(math.pi * (.13 + .74 * i / 14)) * (1 + (.045 if i % 2 else 0)), .16 + .84 * i / 14) for i in range(15)] + [(.2, 1.0)]
    p = [paint(lathe(prof, 22), "#ff5a1f", .5, "#ffb24a"), paint(lathe([(.24, .06), (.27, .1), (.27, .17), (.22, .2)], 16), INK), paint(lathe([(.22, .97), (.28, 1.0), (.27, 1.08), (.12, 1.12)], 16), INK)]
    p += [eye(-.17, .68, -.49, .1, .08, .35, "#22101a", 0), eye(.17, .68, -.49, .1, .08, -.35, "#22101a", 0), paint(box((.36, .05, .1), (0, -.51, .42), bevel=.03), "#22101a")]
    p += [paint(box((.05, .04, .07), (x, -.54, .45), bevel=.008), WHITE) for x in (-.1, 0, .1)]
    p += [paint(tube(curve((0, 0, 1.08), (.02, 0, 1.25), (.12, .02, 1.36), 6), [.03, .03, .028, .026, .024, .022], 6), "#c9a13b"), paint(ball(.08, (.13, .02, 1.4), (1, 1, 1.35), 2), "#ffe9a0", 1)]
    return join(p, "bomber")

# -------------------------------------------------------------------- hero
def hero():
    """Separate pieces, each modelled around its own joint."""
    cloth, cloth2, trim = "#172353", "#344d9c", CYAN
    parts = {}
    parts["h_body"] = join([paint(body([(0, -.02), (.25, 0), (.29, .12), (.25, .3), (.3, .5), (.26, .62), (.1, .68), (0, .69)], squash=(1, .82)), cloth, 0, cloth2),
        paint(lathe([(.262, .2), (.292, .215), (.292, .295), (.262, .31)], 20, (1, .84)), trim, .15), paint(box((.12, .06, .12), (0, -.235, .26), bevel=.02), GOLD),
        paint(tube([(-.21, -.12, .62), (0, -.25, .42), (.19, -.16, .3)], [.035, .035, .03], 8, .5), WHITE), paint(tube([(.21, -.12, .62), (0, -.255, .42), (-.19, -.16, .3)], [.035, .035, .03], 8, .5), WHITE)], "h_body")
    head = [paint(ball(.36, (0, 0, .3), (1, .95, .95)), cloth, 0, cloth2), paint(ball(.3, (0, -.1, .3), (.98, .9, .62)), "#f1c9a5"),
        paint(ball(.345, (0, -.035, .13), (1, .98, .55)), cloth), paint(lathe([(.35, .325), (.367, .34), (.352, .425), (.33, .44)], 24, (1, .96)), trim, .2), paint(box((.2, .05, .1), (0, -.365, .425), bevel=.015), "#e8eefc"),
        paint(ball(.075, (0, .385, .42), sub=2), trim, .2)]
    head += [paint(ball(.052, (.115 * s, -.355, .3), (.8, .5, 1.25), 2), "#0b1226") for s in (-1, 1)] + [paint(ball(.018, (.105 * s, -.382, .33), sub=2), "#ffffff", .6) for s in (-1, 1)]
    head += [paint(box((.13, .03, .025), (.12 * s, -.36, .385), (0, .32 * s, 0), .008), "#0b1226") for s in (-1, 1)]
    # A folded knot and two tapered ties read from the back and from overhead.
    head += [paint(ball(.09, (-.10, .34, .4), (1.2, .85, .98), 2), trim, .13),
        paint(tube([(-.10, .34, .4), (-.23, .43, .49), (-.38, .46, .54), (-.47, .46, .50)], [.027, .062, .058, .008], 6, .45), trim, .14),
        paint(tube([(-.10, .34, .4), (-.25, .4, .39), (-.38, .39, .35)], [.03, .05, .008], 6, .5), cloth2, .12),
        paint(ball(.044, (-.105, .416, .41), sub=2), GOLD, .2)]
    seam = [(.018, -.28, .48), (.027, -.20, .58), (.037, -.08, .636), (.05, .04, .638), (.067, .16, .6), (.08, .26, .515), (.09, .31, .43)]
    head.append(paint(tube(seam, [.012] * len(seam), 6), cloth2))
    parts["h_head"] = join(head, "h_head")
    for s, n in ((-1, "R"), (1, "L")):
        parts["h_arm" + n] = join([paint(tube([(0, 0, .02), (.02 * s, 0, -.14), (.02 * s, -.02, -.28)], [.1, .1, .078], 12), cloth2, 0, cloth), paint(tube([(.02 * s, -.02, -.22), (.02 * s, -.025, -.33)], [.088, .08], 12), WHITE), paint(ball(.085, (.02 * s, -.03, -.38), sub=2), cloth)], "h_arm" + n)
        parts["h_leg" + n] = join([paint(tube([(0, 0, .04), (0, 0, -.12), (0, 0, -.24)], [.125, .12, .09], 12), cloth, 0, cloth2), paint(tube([(0, 0, -.2), (0, 0, -.33)], [.095, .085], 12), WHITE), paint(ball(.1, (0, -.05, -.37), (.9, 1.5, .62), 2), "#0f1530")], "h_leg" + n)
    # katana: grip at the origin, blade along -Y
    n = 14; vs, fs = [], []
    for i in range(n + 1):
        t = i / n; y = -.16 - 1.25 * t; z = .1 * t * t; w = .058 * (1 - max(0, t - .86) / .14)
        vs += [(0, y, z + w), (.014, y, z + w * .3), (0, y, z - w * .9), (-.014, y, z + w * .3)]
    for i in range(n):
        for k in range(4): fs.append((i * 4 + k, i * 4 + (k + 1) % 4, i * 4 + 4 + (k + 1) % 4, i * 4 + 4 + k))
    blade = paint(finish(obj(vs, fs), False), "#d8f3ff", .45)
    parts["h_sword"] = join([blade, paint(tube([(0, .16, -.005), (0, -.12, 0)], [.036, .034], 10), "#0f1530"), paint(tube([(0, -.125, 0), (0, -.155, 0)], [.092, .092], 16), GOLD)], "h_sword")
    return list(parts.values())

# ----------------------------------------------------------------- scenery
def rough(o, amp, freq):
    for v in o.data.vertices: v.co += v.normal * noise.noise(v.co * freq) * amp
    o.data.update(); return o

def rock(i, s):
    o = ball(1, scale=s, sub=3); rough(o, .42, 1.1 + i * .2); rough(o, .12, 3.1)
    for v in o.data.vertices: v.co.z = max(v.co.z, -.25)
    m = o.modifiers.new("d", "DECIMATE"); m.ratio = .42; bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier="d"); finish(o, False)
    paint(o, "#2a3560", 0, "#6f86c4"); o.name = o.data.name = f"rock{i}"; return o

def toro():
    st, st2 = "#46537f", "#8c9ccb"
    p = [paint(lathe([(.42, 0), (.44, .06), (.4, .16), (.24, .22), (.15, .3), (.13, .7), (.17, .86), (.34, .96), (.38, 1.04), (.34, 1.08)], 6, smooth=False), st, 0, st2)]
    p += [paint(lathe([(.21, 1.08), (.23, 1.1), (.23, 1.4), (.21, 1.42)], 6, smooth=False), "#ffc46b", 1)]
    p += [paint(box((.07, .07, .36), (.245 * math.cos(a), .245 * math.sin(a), 1.25), (0, 0, a), .01), st) for a in [math.pi / 3 * i for i in range(6)]]
    p += [paint(lathe([(.54, 1.4), (.56, 1.44), (.3, 1.6), (.1, 1.72), (.06, 1.76), (.12, 1.84), (.1, 1.94), (.001, 2.04)], 6, smooth=False), st, 0, st2)]
    return join(p, "toro")

def torii():
    v, d = "#d8433a", "#1b2142"
    p = [paint(tube([(1.75 * s, 0, 0), (1.62 * s, 0, 3.9)], [.21, .17], 16), "#a22d2a", 0, v) for s in (-1, 1)] + [paint(tube([(1.76 * s, 0, 0), (1.74 * s, 0, .42)], [.26, .24], 16), d) for s in (-1, 1)]
    beam = []
    for i in range(17):
        t = i / 8 - 1; beam.append((t * 2.75, 0, 4.02 + .26 * t * t * abs(t)))
    def bar(path, w, h, lift, col):
        vs, fs = [], []
        for x, _, z in path: vs += [(x, -w, z + lift), (x, w, z + lift), (x, w, z + lift + h), (x, -w, z + lift + h)]
        for i in range(len(path) - 1):
            for k in range(4): fs.append((i * 4 + k, i * 4 + (k + 1) % 4, i * 4 + 4 + (k + 1) % 4, i * 4 + 4 + k))
        fs += [(3, 2, 1, 0), tuple(len(vs) - 4 + k for k in range(4))]
        return paint(finish(obj(vs, fs), False), col)
    p += [bar(beam, .2, .24, 0, v), bar(beam, .27, .16, .24, d), paint(box((4.3, .2, .24), (0, 0, 3.2), bevel=.03), v), paint(box((.4, .16, .6), (0, 0, 3.66), bevel=.02), d), paint(box((.28, .18, .46), (0, 0, 3.66), bevel=.02), GOLD, .35)]
    # rope and paper streamers
    rope = [(x / 8 * 1.55, 0, 2.86 - .34 * (1 - (x / 8) ** 2)) for x in range(-8, 9)]
    p += [paint(tube(rope, [.075] * 17, 8), "#e6d3a0")]
    for x in (-.95, -.32, .32, .95):
        z = 2.86 - .34 * (1 - (x / 1.55) ** 2)
        for k in range(3): p.append(paint(box((.17, .012, .2), (x + (.05 if k % 2 else -.05), 0, z - .17 - .17 * k), (0, .3 if k % 2 else -.3, 0), 0), "#f7f9ff", .12))
    return join(p, "torii")

def pine():
    p = [paint(tube(curve((0, 0, 0), (.5, .1, 1.5), (-.1, 0, 3.1), 8), [.26, .22, .19, .17, .15, .13, .1, .06], 10), "#251b2b", 0, "#4a3a4a")]
    for x, y, z, r in ((.75, .1, 1.75, .85), (-.7, .2, 2.3, .8), (.25, -.4, 2.75, .72), (-.1, .1, 3.35, .78)):
        o = rough(ball(r, (x, y, z), (1, 1, .42), 3), .22, 2.6); p.append(paint(o, "#0f2347", 0, "#3f74b8"))
    return join(p, "pine")

def bamboo():
    p = []
    for k in range(5):
        x, y, h, lean = random.uniform(-.7, .7), random.uniform(-.7, .7), random.uniform(5, 7.5), random.uniform(-.5, .5)
        pts, rad = [], []
        for i in range(19):
            t = i / 18; pts.append((x + lean * t * t, y + lean * .4 * t * t, h * t)); rad.append(.075 * (1 - .5 * t) * (1.22 if i % 3 == 0 else 1))
        p.append(paint(tube(pts, rad, 8), "#1e4a63", 0, "#7fd0d8"))
        for q in range(16):
            t = random.uniform(.5, 1); a = random.uniform(0, 6.28); c = Vector((x + lean * t * t, y + lean * .4 * t * t, h * t)); d = Vector((math.cos(a), math.sin(a), -.35)) * random.uniform(.5, .9); s = Vector((-math.sin(a), math.cos(a), 0)) * .06
            p.append(paint(obj([c[:], (c + d * .4 + s)[:], (c + d)[:], (c + d * .4 - s)[:]], [(0, 1, 2, 3)]), "#2b6f86", 0, "#9be4e0"))
    return join(p, "bamboo")

models = [grunt(), runner(), archer(), brute(), bomber(), *hero(), rock(0, (1, .8, .7)), rock(1, (.7, .9, 1.25)), rock(2, (1.3, .9, .45)), toro(), torii(), pine(), bamboo()]

# ------------------------------------------------ bake occlusion to vertices
scene.render.engine = "CYCLES"; scene.cycles.samples = 48; scene.cycles.device = "CPU"
scene.world = bpy.data.worlds.new("w"); scene.world.light_settings.distance = .7
mat = bpy.data.materials.new("m"); mat.use_nodes = True; tris = 0
for o in models:
    for q in models: q.hide_render = q is not o
    o.data.materials.clear(); o.data.materials.append(mat)
    a = o.data.color_attributes.new("AO", "FLOAT_COLOR", "POINT"); o.data.color_attributes.active_color = a
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
    n = len(o.data.vertices); ao = np.empty(n * 4, np.float32); o.data.color_attributes["AO"].data.foreach_get("color", ao)
    c = np.empty(n * 4, np.float32); o.data.color_attributes["Col"].data.foreach_get("color", c); c = c.reshape(-1, 4)
    k = .28 + .72 * ao.reshape(-1, 4)[:, :1] ** 1.2; g = c[:, 3:4]
    c[:, :3] *= k * (1 - g) + g; c[:, 3] = 1 - c[:, 3]
    o.data.color_attributes.remove(o.data.color_attributes["AO"])
    o.data.color_attributes["Col"].data.foreach_set("color", c.ravel()); o.data.color_attributes.active_color = o.data.color_attributes["Col"]; o.data.color_attributes.render_color_index = 0
    o.data.calc_loop_triangles(); tris += len(o.data.loop_triangles)
    print(f"  {o.name:9} {len(o.data.loop_triangles):6} tris")
for o in models: o.hide_render = False
nt = mat.node_tree; ca = nt.nodes.new("ShaderNodeVertexColor"); ca.layer_name = "Col"; bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
nt.links.new(ca.outputs["Color"], bsdf.inputs["Base Color"]); bsdf.inputs["Roughness"].default_value = .7
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_yup=True, export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_apply=True)
print("total tris", tris)

if PREVIEW:
    import mathutils
    at = {"grunt": (-7, 0), "runner": (-5, 0), "archer": (-3.2, 0), "bomber": (-1.4, 0), "brute": (1, 0), "rock0": (-7, 4), "rock1": (-4.5, 4), "rock2": (-1.6, 4), "toro": (1, 4), "torii": (5.5, 5), "pine": (10, 5), "bamboo": (13, 5)}
    joint = {"h_body": (0, 0, .42), "h_head": (0, 0, 1.08), "h_armL": (.31, 0, 1), "h_armR": (-.31, 0, 1), "h_legL": (.13, 0, .42), "h_legR": (-.13, 0, .42), "h_sword": (-.33, -.03, .62)}
    for o in models:
        if o.name in at: o.location = (*at[o.name], 0)
        else: o.location = Vector(joint[o.name]) + Vector((4, 0, 0))
    bpy.ops.mesh.primitive_plane_add(size=80); g = bpy.context.object; gm = bpy.data.materials.new("g"); gm.use_nodes = True; gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.03, .05, .11, 1); g.data.materials.append(gm)
    # show glow too
    m1 = nt.nodes.new("ShaderNodeMath"); m1.operation = "SUBTRACT"; m1.inputs[0].default_value = 1; nt.links.new(ca.outputs["Alpha"], m1.inputs[1]); m2 = nt.nodes.new("ShaderNodeMath"); m2.operation = "MULTIPLY"; m2.inputs[1].default_value = 3; nt.links.new(m1.outputs[0], m2.inputs[0]); nt.links.new(ca.outputs["Color"], bsdf.inputs["Emission Color"]); nt.links.new(m2.outputs[0], bsdf.inputs["Emission Strength"])
    for loc, e, col in (((-6, -10, 12), 2600, (.75, .85, 1)), ((10, 8, 8), 1800, (.4, .6, 1))):
        l = bpy.data.lights.new("l", "AREA"); l.energy = e; l.size = 5; l.color = col; lo = bpy.data.objects.new("l", l); lo.location = loc; lo.rotation_euler = (Vector((1, 1, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler(); scene.collection.objects.link(lo)
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); cam.data.lens = 42; cam.location = (1.5, -17, 9); cam.rotation_euler = (Vector((2.2, 1.5, 1.1)) - cam.location).to_track_quat("-Z", "Y").to_euler(); scene.collection.objects.link(cam); scene.camera = cam
    scene.world.use_nodes = True; scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.02, .035, .09, 1)
    scene.render.resolution_x, scene.render.resolution_y = 1600, 800; scene.cycles.samples = 40; scene.cycles.use_denoising = True; scene.render.filepath = PREVIEW; bpy.ops.render.render(write_still=True)
